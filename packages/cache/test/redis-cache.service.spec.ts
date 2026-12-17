import Redis from 'ioredis';
import { MetricsService } from '@multiversx/sdk-nestjs-monitoring';
import { RedisCacheService } from '../src/redis-cache/redis-cache.service';
import { RedisTransactionError } from '../src/redis-cache/redis.transaction.error';

describe('RedisCacheService', () => {
  let exec: jest.Mock;
  let commands: any[][];
  let redisCacheService: RedisCacheService;

  beforeEach(() => {
    commands = [];
    exec = jest.fn();

    const multi: any = {
      get: (...args: any[]) => { commands.push(['get', ...args]); return multi; },
      mget: (...args: any[]) => { commands.push(['mget', ...args]); return multi; },
      pttl: (...args: any[]) => { commands.push(['pttl', ...args]); return multi; },
      exec,
    };
    const redis = { multi: () => multi } as unknown as Redis;
    const metricsService = { setRedisDuration: jest.fn() } as unknown as MetricsService;

    redisCacheService = new RedisCacheService(redis, metricsService);
  });

  describe('getWithRemainingTtl', () => {
    it('should return the parsed value and the remaining ttl in seconds', async () => {
      exec.mockResolvedValue([[null, JSON.stringify({ a: 1 })], [null, 1500]]);

      const result = await redisCacheService.getWithRemainingTtl('key');

      expect(commands).toEqual([['get', 'key'], ['pttl', 'key']]);
      expect(result).toEqual({ value: { a: 1 }, remainingTtl: 1.5 });
    });

    it('should return an undefined remaining ttl when the key has no expiration', async () => {
      exec.mockResolvedValue([[null, JSON.stringify('value')], [null, -1]]);

      const result = await redisCacheService.getWithRemainingTtl('key');

      expect(result).toEqual({ value: 'value', remainingTtl: undefined });
    });

    it('should return undefined when the key is missing', async () => {
      exec.mockResolvedValue([[null, null], [null, -2]]);

      const result = await redisCacheService.getWithRemainingTtl('key');

      expect(result).toEqual({ value: undefined, remainingTtl: undefined });
    });

    it('should return undefined when the get command fails', async () => {
      exec.mockResolvedValue([[new Error('get failed'), null], [null, 1000]]);

      const result = await redisCacheService.getWithRemainingTtl('key');

      expect(result).toEqual({ value: undefined, remainingTtl: undefined });
    });

    it('should return the value without remaining ttl when the pttl command fails', async () => {
      exec.mockResolvedValue([[null, JSON.stringify('value')], [new Error('pttl failed'), null]]);

      const result = await redisCacheService.getWithRemainingTtl('key');

      expect(result).toEqual({ value: 'value', remainingTtl: undefined });
    });

    it('should return undefined when redis fails', async () => {
      exec.mockRejectedValue(new Error('redis down'));

      const result = await redisCacheService.getWithRemainingTtl('key');

      expect(result).toEqual({ value: undefined, remainingTtl: undefined });
    });
  });

  describe('getManyWithRemainingTtl', () => {
    it('should return the parsed values and remaining ttls aligned with the keys', async () => {
      exec.mockResolvedValue([
        [null, [JSON.stringify('a'), null, JSON.stringify('c')]],
        [null, 1000],
        [null, -2],
        [null, -1],
      ]);

      const result = await redisCacheService.getManyWithRemainingTtl(['a', 'b', 'c']);

      expect(commands).toEqual([['mget', ['a', 'b', 'c']], ['pttl', 'a'], ['pttl', 'b'], ['pttl', 'c']]);
      expect(result).toEqual({ values: ['a', null, 'c'], remainingTtls: [1, undefined, undefined] });
    });

    it('should return all keys as missing when the mget command fails', async () => {
      exec.mockResolvedValue([[new Error('mget failed'), null], [null, 1000], [null, 1000]]);

      const result = await redisCacheService.getManyWithRemainingTtl(['a', 'b']);

      expect(result).toEqual({ values: [null, null], remainingTtls: [undefined, undefined] });
    });

    it('should return an undefined remaining ttl only for keys whose pttl command fails', async () => {
      exec.mockResolvedValue([[null, [JSON.stringify('a'), JSON.stringify('b')]], [new Error('pttl failed'), null], [null, 2000]]);

      const result = await redisCacheService.getManyWithRemainingTtl(['a', 'b']);

      expect(result).toEqual({ values: ['a', 'b'], remainingTtls: [undefined, 2] });
    });

    it('should return all keys as missing when redis fails', async () => {
      exec.mockRejectedValue(new Error('redis down'));

      const result = await redisCacheService.getManyWithRemainingTtl(['a', 'b']);

      expect(result).toEqual({ values: [null, null], remainingTtls: [undefined, undefined] });
    });

    it('should not call redis for an empty key list', async () => {
      const result = await redisCacheService.getManyWithRemainingTtl([]);

      expect(exec).not.toHaveBeenCalled();
      expect(result).toEqual({ values: [], remainingTtls: [] });
    });
  });
});

describe('RedisCacheService multiOrThrow and typed commands', () => {
  let redis: Record<string, jest.Mock>;
  let exec: jest.Mock;
  let setRedisDuration: jest.Mock;
  let redisCacheService: RedisCacheService;

  beforeEach(() => {
    exec = jest.fn();
    setRedisDuration = jest.fn();
    redis = {
      multi: jest.fn().mockReturnValue({ exec }),
      pfadd: jest.fn().mockResolvedValue(1),
      pfcount: jest.fn().mockResolvedValue(12),
      pfmerge: jest.fn().mockResolvedValue('OK'),
      unlink: jest.fn().mockResolvedValue(2),
      sscan: jest.fn().mockResolvedValue(['5', ['a', 'b']]),
    };
    redisCacheService = new RedisCacheService(redis as unknown as Redis, { setRedisDuration } as unknown as MetricsService);
  });

  describe('multiOrThrow', () => {
    it('returns the results of the commands', async () => {
      exec.mockResolvedValue([[null, 'OK'], [null, 1]]);

      await expect(redisCacheService.multiOrThrow([['set', 'a', '1'], ['expire', 'a', 60]])).resolves.toEqual(['OK', 1]);
      expect(redis.multi).toHaveBeenCalledWith([['set', 'a', '1'], ['expire', 'a', 60]]);
      expect(setRedisDuration).toHaveBeenCalledWith('MULTI', expect.any(Number));
      expect(setRedisDuration.mock.calls[0][1]).toBeGreaterThan(0);
    });

    it('throws every failed command, keeping the results of the others', async () => {
      const wrongType = new Error('WRONGTYPE Operation against a key holding the wrong kind of value');
      const invalidTtl = new Error('ERR invalid expire time in \'set\' command');
      exec.mockResolvedValue([[null, 'OK'], [wrongType, null], [invalidTtl, null]]);
      const logError = jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      const error = await redisCacheService.multiOrThrow([['set', 'a', '1'], ['sadd', 'a', 'x'], ['set', 'b', '1', 'EX', 0]]).catch(error => error);

      expect(error).toBeInstanceOf(RedisTransactionError);
      expect(error.message).toBe(`2 of 3 commands failed in the redis transaction, first #1 SADD: ${wrongType.message}`);
      expect(error.errors).toEqual([{ index: 1, command: 'SADD', error: wrongType }, { index: 2, command: 'SET', error: invalidTtl }]);
      expect(error.results).toEqual(['OK', null, null]);
      expect(error.aborted).toBe(false);
      expect(error.cause).toBe(wrongType);
      expect(logError).toHaveBeenCalledWith('An error occurred while trying to multi in redis.', expect.objectContaining({ commandsCount: 3, firstCommand: 'set' }));
    });

    it('throws the errors of an EXECABORT as an aborted transaction', async () => {
      const oom = new Error('OOM command not allowed when used memory > \'maxmemory\'');
      exec.mockRejectedValue(Object.assign(new Error('EXECABORT Transaction discarded because of previous errors.'), { previousErrors: [oom] }));
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      const error = await redisCacheService.multiOrThrow([['set', 'a', '1']]).catch(error => error);

      expect(error).toBeInstanceOf(RedisTransactionError);
      expect(error.aborted).toBe(true);
      expect(error.errors).toEqual([{ error: oom }]);
      expect(error.cause).toBe(oom);
      expect(error.message).toBe(`The redis transaction was aborted, no command ran: ${oom.message}`);
    });

    it('rethrows a connection error as is', async () => {
      const closed = new Error('Connection is closed.');
      exec.mockRejectedValue(closed);
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      await expect(redisCacheService.multiOrThrow([['set', 'a', '1']])).rejects.toBe(closed);
    });

    it('throws when the transaction is aborted without an answer', async () => {
      exec.mockResolvedValue(null);
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      const error = await redisCacheService.multiOrThrow([['set', 'a', '1']]).catch(error => error);

      expect(error).toBeInstanceOf(RedisTransactionError);
      expect(error.aborted).toBe(true);
      expect(error.message).toBe('The redis transaction was aborted, no command ran');
    });

    it('setMany logs a failed command once instead of losing it silently', async () => {
      exec.mockResolvedValue([[null, 'OK'], [new Error('ERR value is not an integer or out of range'), null]]);
      const logError = jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      await expect(redisCacheService.setMany(['a', 'b'], [1, 2], 60)).resolves.toBeUndefined();

      expect(logError).toHaveBeenCalledTimes(1);
      expect(logError).toHaveBeenCalledWith('RedisCache - An error occurred while trying to set many in redis cache.', expect.objectContaining({
        error: expect.stringContaining('1 of 2 commands failed in the redis transaction, first #1 SET'),
      }));
    });

    it.each([0, -5, NaN, 1.5])('setMany does not cache, nor call redis, for the ttl %p', async (ttl) => {
      const logError = jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      await redisCacheService.setMany(['a'], [1], ttl);

      expect(redis.multi).not.toHaveBeenCalled();
      expect(logError).not.toHaveBeenCalled();
    });

    it('deleteByPattern deletes each scanned page until the cursor is back to 0', async () => {
      redis.scan = jest.fn()
        .mockResolvedValueOnce(['3', ['a', 'b']])
        .mockResolvedValueOnce(['7', []])
        .mockResolvedValueOnce(['0', ['c']]);
      redis.del = jest.fn().mockResolvedValue(1);

      await redisCacheService.deleteByPattern('prefix:*');

      expect(redis.scan.mock.calls).toEqual([
        ['0', 'MATCH', 'prefix:*', 'COUNT', 1000],
        ['3', 'MATCH', 'prefix:*', 'COUNT', 1000],
        ['7', 'MATCH', 'prefix:*', 'COUNT', 1000],
      ]);
      expect(redis.del.mock.calls).toEqual([[['a', 'b']], [['c']]]);
      expect(redis.multi).not.toHaveBeenCalled();
    });

    it('refuses a command without a name before sending anything', async () => {
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      await expect(redisCacheService.multiOrThrow([['set', 'a', '1'], []])).rejects.toThrow('Redis command #1 has no name');
      expect(redis.multi).not.toHaveBeenCalled();
    });

    it('returns [] for no commands without calling redis', async () => {
      await expect(redisCacheService.multiOrThrow([])).resolves.toEqual([]);
      expect(redis.multi).not.toHaveBeenCalled();
    });
  });

  describe('typed commands', () => {
    it('pfadd passes the elements as one array', async () => {
      await expect(redisCacheService.pfadd('hll', ['a', 'b'])).resolves.toBe(1);
      expect(redis.pfadd).toHaveBeenCalledWith('hll', ['a', 'b']);
      expect(setRedisDuration).toHaveBeenCalledWith('PFADD', expect.any(Number));
    });

    it('pfcount counts the union of one or more keys, 0 for none', async () => {
      await expect(redisCacheService.pfcount('a')).resolves.toBe(12);
      await expect(redisCacheService.pfcount(['a', 'b'])).resolves.toBe(12);
      await expect(redisCacheService.pfcount([])).resolves.toBe(0);
      expect(redis.pfcount.mock.calls).toEqual([[['a']], [['a', 'b']]]);
    });

    it('pfmerge merges the sources into the destination', async () => {
      await redisCacheService.pfmerge('dest', ['a', 'b']);
      expect(redis.pfmerge).toHaveBeenCalledWith('dest', ['a', 'b']);
    });

    it('unlink deletes one or more keys, without calling redis for none', async () => {
      await expect(redisCacheService.unlink(['a', 'b'])).resolves.toBe(2);
      await expect(redisCacheService.unlink([])).resolves.toBe(0);
      expect(redis.unlink).toHaveBeenCalledTimes(1);
      expect(redis.unlink).toHaveBeenCalledWith(['a', 'b']);
    });

    it('sscan passes the cursor, match and count', async () => {
      await expect(redisCacheService.sscan('set', 0, { match: 'erd*', count: 100 })).resolves.toEqual(['5', ['a', 'b']]);
      await redisCacheService.sscan('set', '5');
      expect(redis.sscan.mock.calls).toEqual([['set', 0, 'MATCH', 'erd*', 'COUNT', 100], ['set', '5']]);
    });

    it('logs and rethrows a command error, logging the key count instead of every key', async () => {
      redis.unlink.mockRejectedValue(new Error('down'));
      const logError = jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      await expect(redisCacheService.unlink(['a', 'b', 'c'])).rejects.toThrow('down');
      expect(setRedisDuration).toHaveBeenCalledWith('UNLINK', expect.any(Number));
      expect(logError).toHaveBeenCalledWith('An error occurred while trying to unlink in redis.', { exception: 'Error: down', keysCount: 3, firstKey: 'a' });
    });
  });
});
