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
      exists: jest.fn().mockResolvedValue(2),
      scan: jest.fn(),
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

    it('reports an EXECABORT without command errors as an aborted transaction too', async () => {
      const execAbort = Object.assign(new Error('EXECABORT Transaction discarded because of: OOM command not allowed'), { previousErrors: [] });
      exec.mockRejectedValue(execAbort);
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      const error = await redisCacheService.multiOrThrow([['set', 'a', '1']]).catch(error => error);

      expect(error).toBeInstanceOf(RedisTransactionError);
      expect(error).toMatchObject({ aborted: true, errors: [{ error: execAbort }], cause: execAbort });
    });

    it('rethrows a connection error as is', async () => {
      const closed = new Error('Connection is closed.');
      exec.mockRejectedValue(closed);
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      await expect(redisCacheService.multiOrThrow([['set', 'a', '1']])).rejects.toBe(closed);
    });

    it('rethrows a client timeout as is, since the commands may have run', async () => {
      const timeout = Object.assign(new Error('Command timed out'), { previousErrors: [new Error('Command timed out')] });
      exec.mockRejectedValue(timeout);
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      await expect(redisCacheService.multiOrThrow([['incr', 'a']])).rejects.toBe(timeout);
    });

    it('throws when the transaction is aborted without an answer', async () => {
      exec.mockResolvedValue(null);
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      const error = await redisCacheService.multiOrThrow([['set', 'a', '1']]).catch(error => error);

      expect(error).toBeInstanceOf(RedisTransactionError);
      expect(error.aborted).toBe(true);
      expect(error.message).toBe('The redis transaction was aborted, no command ran');
    });

    it.each([[0, 0], [-5, 0], [NaN, 1], [1.5, 1], ['abc', 1], ['', 1], [' 60 ', 1], ['060', 1], ['1e2', 1], [true, 1]])('set and setMany do not cache for the ttl %p, with %p warnings each', async (ttl, warnings) => {
      redis.set = jest.fn();
      const logWarn = jest.spyOn((redisCacheService as any).logger, 'warn').mockImplementation(() => { });

      await redisCacheService.set('a', 1, ttl as unknown as number);
      expect(logWarn).toHaveBeenCalledTimes(warnings);
      await redisCacheService.setMany(['a'], [1], ttl as unknown as number);
      expect(logWarn).toHaveBeenCalledTimes(2 * warnings);

      expect(redis.set).not.toHaveBeenCalled();
      expect(redis.multi).not.toHaveBeenCalled();
    });

    it('set and setMany accept a ttl given as a numeric string', async () => {
      redis.set = jest.fn().mockResolvedValue('OK');
      exec.mockResolvedValue([[null, 'OK']]);

      await redisCacheService.set('a', 1, '60' as unknown as number);
      await redisCacheService.setMany(['b'], [2], '60' as unknown as number);

      expect(redis.set).toHaveBeenCalledWith('a', '1', 'EX', '60');
      expect(redis.multi).toHaveBeenCalledWith([['set', 'b', '2', 'EX', '60']]);
    });

    it('getMany returns [] for no keys without calling redis', async () => {
      redis.mget = jest.fn();

      await expect(redisCacheService.getMany([])).resolves.toEqual([]);
      expect(redis.mget).not.toHaveBeenCalled();
    });

    it('set stores without an expiration for a null ttl, with one for a positive integer', async () => {
      redis.set = jest.fn().mockResolvedValue('OK');

      await redisCacheService.set('a', 1, null);
      await redisCacheService.set('b', 2, 60);

      expect(redis.set.mock.calls).toEqual([['a', '1'], ['b', '2', 'EX', 60]]);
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

    it('refuses a command without a name or with an uppercase one before sending anything', async () => {
      jest.spyOn((redisCacheService as any).logger, 'error').mockImplementation(() => { });

      await expect(redisCacheService.multiOrThrow([['set', 'a', '1'], []])).rejects.toThrow('Redis command #1 has no name');
      await expect(redisCacheService.multiOrThrow([['SET', 'a', '1']])).rejects.toThrow("Redis command #0 'SET' must be lowercase");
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

    it('exists counts the existing keys, without calling redis for none', async () => {
      await expect(redisCacheService.exists(['a', 'b'])).resolves.toBe(2);
      await expect(redisCacheService.exists([])).resolves.toBe(0);
      expect(redis.exists.mock.calls).toEqual([[['a', 'b']]]);
      expect(setRedisDuration).toHaveBeenCalledWith('EXISTS', expect.any(Number));
    });

    it('scan returns every matching key, 1000 per SCAN by default', async () => {
      redis.scan
        .mockResolvedValueOnce(['3', ['a', 'b']])
        .mockResolvedValueOnce(['0', ['c']])
        .mockResolvedValueOnce(['0', ['d']]);

      await expect(redisCacheService.scan('prefix:*')).resolves.toEqual(['a', 'b', 'c']);
      await expect(redisCacheService.scan('other:*', 50)).resolves.toEqual(['d']);

      expect(redis.scan.mock.calls).toEqual([
        ['0', 'MATCH', 'prefix:*', 'COUNT', 1000],
        ['3', 'MATCH', 'prefix:*', 'COUNT', 1000],
        ['0', 'MATCH', 'other:*', 'COUNT', 50],
      ]);
      expect(setRedisDuration).toHaveBeenCalledWith('SCAN', expect.any(Number));
    });

    it.each([0, -1, 1.5, NaN])('scan and sscan refuse the count %p without calling redis', async (count) => {
      await expect(redisCacheService.scan('prefix:*', count)).rejects.toThrow(`Redis SCAN count must be a positive integer, got ${count}`);
      await expect(redisCacheService.sscan('set', 0, { count })).rejects.toThrow(`Redis SCAN count must be a positive integer, got ${count}`);
      expect(redis.scan).not.toHaveBeenCalled();
      expect(redis.sscan).not.toHaveBeenCalled();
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

describe('RedisCacheService writes with ttl', () => {
  let multi: jest.Mock;
  let exec: jest.Mock;
  let redis: Record<string, jest.Mock>;
  let redisCacheService: RedisCacheService;

  let queued: any[][];

  beforeEach(() => {
    exec = jest.fn();
    queued = [];
    const transaction: any = { exec };
    for (const name of ['incr', 'decr', 'incrby', 'expire', 'hset', 'hincrby', 'zadd', 'zincrby', 'sadd', 'rpush']) {
      transaction[name] = (...args: any[]) => { queued.push([name, ...args]); return transaction; };
    }
    multi = jest.fn().mockReturnValue(transaction);
    redis = {
      multi,
      incr: jest.fn().mockResolvedValue(1),
      decr: jest.fn().mockResolvedValue(-1),
      incrby: jest.fn().mockResolvedValue(5),
      expire: jest.fn(),
      hset: jest.fn().mockResolvedValue(1),
      hincrby: jest.fn().mockResolvedValue(3),
      zadd: jest.fn().mockResolvedValue(1),
      zincrby: jest.fn().mockResolvedValue('2'),
      sadd: jest.fn().mockResolvedValue(2),
      rpush: jest.fn().mockResolvedValue(2),
    };
    const metricsService = { setRedisDuration: jest.fn() } as unknown as MetricsService;

    redisCacheService = new RedisCacheService(redis as unknown as Redis, metricsService);
  });

  const cases: { name: string, run: (service: RedisCacheService, ttl: number | null) => Promise<any>, command: any[], direct: string, result: any }[] = [
    { name: 'increment', run: (s, ttl) => s.increment('key', ttl), command: ['incr', 'key'], direct: 'incr', result: 1 },
    { name: 'decrement', run: (s, ttl) => s.decrement('key', ttl), command: ['decr', 'key'], direct: 'decr', result: -1 },
    { name: 'incrby', run: (s, ttl) => s.incrby('key', 5, ttl), command: ['incrby', 'key', 5], direct: 'incrby', result: 5 },
    { name: 'hset', run: (s, ttl) => s.hset('hash', 'field', { a: 1 }, true, ttl), command: ['hset', 'hash', 'field', '{"a":1}'], direct: 'hset', result: 1 },
    { name: 'hsetMany', run: (s, ttl) => s.hsetMany('hash', [['f1', 1], ['f2', 'v']], true, ttl), command: ['hset', 'hash', new Map([['f1', '1'], ['f2', '"v"']])], direct: 'hset', result: 1 },
    { name: 'hincrby', run: (s, ttl) => s.hincrby('hash', 'field', 3, ttl), command: ['hincrby', 'hash', 'field', 3], direct: 'hincrby', result: 3 },
    { name: 'zadd', run: (s, ttl) => s.zadd('key', 'member', 7, ['NX'], ttl), command: ['zadd', 'key', 'NX', 7, 'member'], direct: 'zadd', result: 1 },
    { name: 'zincrby', run: (s, ttl) => s.zincrby('key', 'member', 2, ttl), command: ['zincrby', 'key', 2, 'member'], direct: 'zincrby', result: '2' },
    { name: 'saddWithTtl', run: (s, ttl) => s.saddWithTtl('key', ['a', 'b'], ttl as number), command: ['sadd', 'key', ['a', 'b']], direct: 'sadd', result: 2 },
    { name: 'rpush', run: (s, ttl) => s.rpush('key', ['a', 'b'], ttl), command: ['rpush', 'key', ['a', 'b']], direct: 'rpush', result: undefined },
  ];

  const keyOf = (command: any[]) => command[1];

  it.each(cases)('$name should run the command and EXPIRE in one transaction when a ttl is given', async ({ run, command, direct, result }) => {
    exec.mockResolvedValue([[null, result ?? 2], [null, 1]]);

    const value = await run(redisCacheService, 60);

    expect(queued).toEqual([command, ['expire', keyOf(command), 60]]);
    expect(redis[direct]).not.toHaveBeenCalled();
    expect(redis.expire).not.toHaveBeenCalled();
    expect(value).toEqual(result);
  });

  it.each(cases.filter(c => c.name !== 'saddWithTtl'))('$name should run only the command and leave the expiration unchanged without a ttl', async ({ run, command, direct, result }) => {
    const value = await run(redisCacheService, null);

    expect(multi).not.toHaveBeenCalled();
    expect(redis.expire).not.toHaveBeenCalled();
    expect(redis[direct]).toHaveBeenCalledTimes(1);
    expect(redis[direct]).toHaveBeenCalledWith(...command.slice(1));
    expect(value).toEqual(result);
  });

  it.each(cases.filter(c => c.name !== 'saddWithTtl'))('$name should reject a ttl of 0 or below before writing', async ({ run, direct }) => {
    await expect(run(redisCacheService, 0)).rejects.toThrow('The ttl must be a positive integer number of seconds, got 0');
    await expect(run(redisCacheService, -1)).rejects.toThrow('The ttl must be a positive integer number of seconds, got -1');

    expect(multi).not.toHaveBeenCalled();
    expect(redis[direct]).not.toHaveBeenCalled();
  });

  it('should write without a ttl when the ttl is undefined', async () => {
    await redisCacheService.incrby('key', 5, undefined);

    expect(multi).not.toHaveBeenCalled();
    expect(redis.incrby).toHaveBeenCalledWith('key', 5);
  });

  it.each([1.5, -1.5, NaN, Infinity, -Infinity, 1e16, '60'])('should reject the ttl %p in increment and decrement before writing', async (ttl) => {
    await expect(redisCacheService.increment('key', ttl as any)).rejects.toThrow('The ttl must be a positive integer number of seconds');
    await expect(redisCacheService.decrement('key', ttl as any)).rejects.toThrow('The ttl must be a positive integer number of seconds');

    expect(multi).not.toHaveBeenCalled();
    expect(redis.incr).not.toHaveBeenCalled();
    expect(redis.decr).not.toHaveBeenCalled();
  });

  it('should throw the original error when the transaction is discarded with EXECABORT', async () => {
    const oom = new Error("OOM command not allowed when used memory > 'maxmemory'.");
    exec.mockRejectedValue(Object.assign(new Error('EXECABORT Transaction discarded because of previous errors.'), { previousErrors: [oom] }));

    await expect(redisCacheService.increment('key', 60)).rejects.toBe(oom);
  });

  it('should throw the exec error when it has no previous errors', async () => {
    exec.mockRejectedValue(new Error('connection lost'));

    await expect(redisCacheService.increment('key', 60)).rejects.toThrow('connection lost');
  });

  it('rpush should throw when a ttl is given and the transaction fails', async () => {
    exec.mockResolvedValue([[new Error('WRONGTYPE'), null], [null, 1]]);

    await expect(redisCacheService.rpush('key', ['a'], 60)).rejects.toThrow('WRONGTYPE');
  });

  it('rpush should throw on an invalid ttl', async () => {
    await expect(redisCacheService.rpush('key', ['a'], 1.5)).rejects.toThrow('The ttl must be a positive integer number of seconds');

    expect(redis.rpush).not.toHaveBeenCalled();
  });

  it('rpush should keep logging without throwing when no ttl is given', async () => {
    redis.rpush.mockRejectedValue(new Error('WRONGTYPE'));

    await expect(redisCacheService.rpush('key', ['a'])).resolves.toBeUndefined();
  });

  it('should reject a ttl that is not an integer before writing', async () => {
    await expect(redisCacheService.incrby('key', 5, 1.5)).rejects.toThrow('The ttl must be a positive integer number of seconds, got 1.5');

    expect(multi).not.toHaveBeenCalled();
    expect(redis.incrby).not.toHaveBeenCalled();
  });

  it('should throw when a command in the transaction fails', async () => {
    exec.mockResolvedValue([[new Error('WRONGTYPE'), null], [null, 1]]);

    await expect(redisCacheService.incrby('key', 5, 60)).rejects.toThrow('WRONGTYPE');
  });

  it('should throw when EXPIRE fails in the transaction', async () => {
    exec.mockResolvedValue([[null, 5], [new Error('expire failed'), null]]);

    await expect(redisCacheService.increment('key', 60)).rejects.toThrow('expire failed');
  });

  it('should throw when the transaction is aborted', async () => {
    exec.mockResolvedValue(null);

    await expect(redisCacheService.hincrby('hash', 'field', 1, 60)).rejects.toThrow('The redis transaction was aborted');
  });

  it.each([0, -1, 1.5, 1e16, null as unknown as number])('saddWithTtl should reject the ttl %p before writing', async (ttl) => {
    await expect(redisCacheService.saddWithTtl('key', ['a'], ttl)).rejects.toThrow('saddWithTtl requires a positive integer ttl in seconds');

    expect(multi).not.toHaveBeenCalled();
    expect(redis.sadd).not.toHaveBeenCalled();
  });

  it('saddWithTtl should not call redis for an empty value list', async () => {
    const value = await redisCacheService.saddWithTtl('key', [], 60);

    expect(value).toBe(0);
    expect(multi).not.toHaveBeenCalled();
    expect(redis.sadd).not.toHaveBeenCalled();
  });
});
