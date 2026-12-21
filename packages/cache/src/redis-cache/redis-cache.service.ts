import Redis, { ChainableCommander } from 'ioredis';
import { Inject, Injectable } from '@nestjs/common';
import { MetricsService, PerformanceProfiler } from '@multiversx/sdk-nestjs-monitoring';
import { OriginLogger } from '@multiversx/sdk-nestjs-common';
import { REDIS_CLIENT_TOKEN } from '@multiversx/sdk-nestjs-redis';
import { RedisCommand, RedisCommandError, RedisTransactionError } from './redis.transaction.error';
import { isCacheableTtl } from './redis.ttl.utils';

@Injectable()
export class RedisCacheService {
  private static readonly SCAN_COUNT = 1000;
  private readonly logger = new OriginLogger(RedisCacheService.name);

  constructor(
    @Inject(REDIS_CLIENT_TOKEN) private readonly redis: Redis,
    private readonly metricsService: MetricsService,
  ) { }

  async get<T>(
    key: string,
  ): Promise<T | undefined> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      const data = await this.redis.get(key);
      if (data) {
        return JSON.parse(data);
      }
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to get from redis cache.', {
          cacheKey: key,
          error: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('GET', performanceProfiler.duration);
    }
    return undefined;
  }

  async getMany<T>(
    keys: string[],
  ): Promise<(T | undefined | null)[]> {
    if (keys.length === 0) {
      return [];
    }

    const performanceProfiler = new PerformanceProfiler();
    try {
      const items = await this.redis.mget(keys);
      const values = items.map(item => item ? JSON.parse(item) as T : null);
      return values;
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to get many keys from redis cache.',
          {
            cacheKeys: keys,
            exception: error?.toString(),
          });
      }
      return [];
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('MGET', performanceProfiler.duration);
    }
  }

  /**
   * Reads a value together with its remaining ttl (in seconds), in a single round-trip.
   * remainingTtl is undefined when the key is missing, has no expiration or its ttl could not be read.
   */
  async getWithRemainingTtl<T>(
    key: string,
  ): Promise<{ value: T | undefined, remainingTtl: number | undefined }> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      const results = await this.redis.multi().get(key).pttl(key).exec();
      const [[getError, data], [pttlError, pttl]] = results ?? [[null, null], [null, null]];
      if (getError) {
        throw getError;
      }

      if (!data) {
        return { value: undefined, remainingTtl: undefined };
      }

      return {
        value: JSON.parse(data as string) as T,
        remainingTtl: pttlError ? undefined : this.toRemainingTtl(pttl),
      };
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to get value and ttl from redis cache.', {
          cacheKey: key,
          error: error?.toString(),
        });
      }
      return { value: undefined, remainingTtl: undefined };
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('GETWITHTTL', performanceProfiler.duration);
    }
  }

  /**
   * Reads many values together with their remaining ttls (in seconds), in a single round-trip.
   * Missing keys have value null; remainingTtl is undefined when the key is missing, has no expiration or its ttl could not be read.
   * On error all keys are returned as missing, so values stay aligned with keys.
   */
  async getManyWithRemainingTtl<T>(
    keys: string[],
  ): Promise<{ values: (T | null)[], remainingTtls: (number | undefined)[] }> {
    if (keys.length === 0) {
      return { values: [], remainingTtls: [] };
    }

    const performanceProfiler = new PerformanceProfiler();
    try {
      const multi = this.redis.multi().mget(keys);
      for (const key of keys) {
        multi.pttl(key);
      }

      const [[mgetError, items], ...pttlResults] = await multi.exec() ?? [[null, null]];
      if (mgetError || !Array.isArray(items)) {
        throw mgetError ?? new Error('Invalid mget result');
      }

      return {
        values: items.map(item => item ? JSON.parse(item) as T : null),
        remainingTtls: keys.map((_, index) => {
          const [pttlError, pttl] = pttlResults[index] ?? [null, null];
          return pttlError ? undefined : this.toRemainingTtl(pttl);
        }),
      };
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to get many keys and ttls from redis cache.', {
          cacheKeys: keys,
          error: error?.toString(),
        });
      }
      return {
        values: keys.map(() => null),
        remainingTtls: keys.map(() => undefined),
      };
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('MGETWITHTTL', performanceProfiler.duration);
    }
  }

  async setnx<T>(
    key: string,
    value: T,
    cacheNullable: boolean = true,
  ): Promise<boolean> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      if (!cacheNullable && value == null) {
        return false;
      }

      const result = await this.redis.setnx(key, JSON.stringify(value));
      return result === 1;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('SETNX', performanceProfiler.duration);
    }
  }

  async set<T>(
    key: string,
    value: T,
    ttl: number | null = null,
    cacheNullable: boolean = true,
  ): Promise<void> {
    if (value === undefined) {
      return;
    }

    if (!cacheNullable && value == null) {
      return;
    }

    // null means no expiration; NaN would otherwise store the key without one
    if (ttl !== null && !isCacheableTtl(ttl)) {
      this.warnInvalidTtl(ttl);
      return;
    }

    const performanceProfiler = new PerformanceProfiler();
    try {
      if (!ttl) {
        await this.redis.set(key, JSON.stringify(value));
      } else {
        await this.redis.set(key, JSON.stringify(value), 'EX', ttl);
      }
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to set in redis cache.', {
          cacheKey: key,
          error: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('SET', performanceProfiler.duration);
    }
  }

  /** Logs a ttl that cannot be stored, except a number of 0 or below, which means "do not cache". */
  private warnInvalidTtl(ttl: unknown): void {
    if (!(typeof ttl === 'number' && ttl <= 0)) {
      this.logger.warn(`Not cached in redis: the ttl must be a positive integer number of seconds, got ${typeof ttl} '${ttl}'`);
    }
  }

  async setMany<T>(
    keys: string[],
    values: T[],
    ttl: number,
    cacheNullable: boolean = true,
  ): Promise<void> {
    if (!isCacheableTtl(ttl)) {
      this.warnInvalidTtl(ttl);
      return;
    }

    const performanceProfiler = new PerformanceProfiler();
    try {
      let commands = [];
      if (!cacheNullable) {
        commands = keys.map((key, index) => {
          if (values[index] == null) {
            return [];
          }
          return ['set', key, JSON.stringify(values[index]), 'EX', ttl.toString()];
        });

        commands = commands.filter(command => command.length !== 0);
      } else {
        commands = keys.map((key, index) => {
          return ['set', key, JSON.stringify(values[index]), 'EX', ttl.toString()];
        });
      }
      await this.execMultiOrThrow(commands);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to set many in redis cache.', {
          cacheKey: keys,
          error: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('SETMANY', performanceProfiler.duration);
    }
  }

  async expire(
    key: string,
    ttl: number,
  ): Promise<void> {
    await this.redis.expire(key, ttl);
  }

  async pexpire(
    key: string,
    ttl: number,
  ): Promise<void> {
    await this.redis.pexpire(key, ttl);
  }

  async delete(
    key: string,
  ): Promise<void> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      await this.redis.del(key);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to delete from redis cache.', {
          cacheKey: key,
          error: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('DEL', performanceProfiler.duration);
    }
  }

  async deleteMany(keys: string[]): Promise<void> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      await this.redis.del(keys);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to delete multiple keys from redis cache.', {
          error: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('DELMANY', performanceProfiler.duration);
    }
  }

  async deleteByPattern(keyPattern: string): Promise<void> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      // page by page, so the matched keys are never all in memory; SCAN tolerates keys deleted while it iterates
      let cursor = '0';
      do {
        const [nextCursor, keys] = await this.redis.scan(cursor, 'MATCH', keyPattern, 'COUNT', RedisCacheService.SCAN_COUNT);
        cursor = nextCursor;
        if (keys.length > 0) {
          await this.redis.del(keys);
        }
      } while (cursor !== '0');
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to delete from redis cache by pattern.', {
          error: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('MDEL', performanceProfiler.duration);
    }
  }

  async flushDb(): Promise<void> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      await this.redis.flushdb();
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to delete multiple keys from redis cache.', {
          error: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('FLUSHDB', performanceProfiler.duration);
    }
  }

  async getOrSet<T>(
    key: string,
    createValueFunc: () => Promise<T>,
    ttl: number,
    cacheNullable: boolean = true,
  ): Promise<T> {
    const cachedData = await this.get<T>(key);
    if (cachedData !== undefined) {
      return cachedData;
    }

    const internalCreateValueFunc = this.buildInternalCreateValueFunc<T>(key, createValueFunc);
    const value = await internalCreateValueFunc();
    await this.set<T>(key, value, ttl, cacheNullable);
    return value;
  }

  async setOrUpdate<T>(
    key: string,
    createValueFunc: () => Promise<T>,
    ttl: number,
    cacheNullable: boolean = true,
  ): Promise<T> {
    const internalCreateValueFunc = this.buildInternalCreateValueFunc<T>(key, createValueFunc);
    const value = await internalCreateValueFunc();
    await this.set<T>(key, value, ttl, cacheNullable);
    return value;
  }

  async scan(pattern: string, count: number = RedisCacheService.SCAN_COUNT): Promise<string[]> {
    this.assertScanCount(count);

    return await this.runCommand('SCAN', { pattern }, async () => {
      const found: string[] = [];
      let cursor = '0';
      do {
        const [nextCursor, keys] = await this.redis.scan(cursor, 'MATCH', pattern, 'COUNT', count);
        cursor = nextCursor;
        for (const key of keys) {
          found.push(key);
        }
      } while (cursor !== '0');

      return found;
    });
  }

  async increment(
    key: string,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(key, ttl, client => client.incr(key));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to increment redis key.', {
          cacheKey: key,
          error: error?.toString(),
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('INCR', performanceProfiler.duration);
    }
  }

  async incrby(
    key: string,
    value: number | string,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(key, ttl, client => client.incrby(key, value));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to incrby redis key.', {
          cacheKey: key,
          error: error?.toString(),
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('INCRBY', performanceProfiler.duration);
    }
  }

  async decrement(
    key: string,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(key, ttl, client => client.decr(key));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('RedisCache - An error occurred while trying to decrement redis key.', {
          cacheKey: key,
          error: error?.toString(),
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('DECR', performanceProfiler.duration);
    }
  }

  async hget<T>(
    hash: string,
    field: string,
  ): Promise<T | null> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      const data = await this.redis.hget(hash, field);
      if (data) {
        return JSON.parse(data);
      }
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to hget from redis.', {
          hash, field,
          exception: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('HGET', performanceProfiler.duration);
    }
    return null;
  }

  async hgetall(
    hash: string,
  ): Promise<Record<string, any> | null> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      const data = await this.redis.hgetall(hash);
      if (!data) {
        return null;
      }

      const response: Record<string, any> = {};
      for (const key of Object.keys(data)) {
        response[key] = JSON.parse(data[key]);
      }

      return response;
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to hgetall from redis.', {
          hash,
          exception: error?.toString(),
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('HGETALL', performanceProfiler.duration);
    }
    return null;
  }

  async hset<T>(
    hash: string,
    field: string,
    value: T,
    cacheNullable: boolean = true,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      if (!cacheNullable && value == null) {
        return 0;
      }
      return await this.withTtl<number>(hash, ttl, client => client.hset(hash, field, JSON.stringify(value)));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to hset in redis.', {
          hash, field, value,
          exception: error?.toString(),
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('HSET', performanceProfiler.duration);
    }
  }

  async hsetMany(
    hash: string,
    fieldsValues: [string, any][],
    cacheNullable: boolean = true,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      const hashMap = new Map<string, string>();
      for (const [field, value] of fieldsValues) {
        if (!cacheNullable && value == null) {
          continue;
        }
        hashMap.set(field, JSON.stringify(value));
      }
      if (hashMap.size === 0) {
        return 0;
      }
      return await this.withTtl<number>(hash, ttl, client => client.hset(hash, hashMap));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to hset many in redis.', {
          hash, fieldsValues,
          exception: error?.toString(),
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('HMSET', performanceProfiler.duration);
    }
  }

  async hincrby(
    hash: string,
    field: string,
    value: number | string,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(hash, ttl, client => client.hincrby(hash, field, value));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to hincrby in redis.', {
          hash, field, value,
          exception: error?.toString(),
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('HINCRBY', performanceProfiler.duration);
    }
  }

  async hkeys(
    hash: string,
  ): Promise<string[]> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.hkeys(hash);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to hkeys in redis.', {
          hash,
          exception: error?.toString(),
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('HKEYS', performanceProfiler.duration);
    }
  }

  async zadd(
    key: string,
    member: string,
    value: number,
    options: string[] = [],
    ttl: number | null = null,
  ): Promise<string | number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<string | number>(key, ttl, client => client.zadd(key, ...options, value, member));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to zadd in redis.', {
          exception: error?.toString(),
          key,
          member,
          value,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZADD', performanceProfiler.duration);
    }
  }

  async zincrby(
    key: string,
    member: string,
    increment: number,
    ttl: number | null = null,
  ): Promise<string> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<string>(key, ttl, client => client.zincrby(key, increment, member));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to zincrby in redis.', {
          exception: error?.toString(),
          key,
          member,
          increment,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZINCRBY', performanceProfiler.duration);
    }
  }

  async zrank(
    key: string,
    member: string,
  ): Promise<number | null> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.zrank(key, member);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to get zrank from redis.', {
          exception: error?.toString(),
          key,
          member,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZRANK', performanceProfiler.duration);
    }
  }


  async keys(
    key: string,
  ): Promise<string[]> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.keys(key);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to get keys from redis.', {
          exception: error?.toString(),
          key,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('KEYS', performanceProfiler.duration);
    }
  }

  async zrevrank(
    key: string,
    member: string,
  ): Promise<number | null> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.zrevrank(key, member);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to get zrevrank from redis.', {
          exception: error?.toString(),
          key,
          member,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZREVRANK', performanceProfiler.duration);
    }
  }

  async sadd(
    key: string,
    ...values: string[]
  ): Promise<number | null> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.sadd(key, ...values);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to sadd redis.', {
          exception: error?.toString(),
          key,
          ...values,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('SADD', performanceProfiler.duration);
    }
  }

  /**
   * Adds the values to a set and sets the key's expiration in the same transaction,
   * so the set can never be left without a ttl.
   *
   * @param key - The key of the set.
   * @param values - The values to add. Nothing is written when empty.
   * @param ttl - The ttl in seconds, applied on every write (sliding expiration). Must be a positive integer.
   * @returns The number of values that were added to the set.
   */
  async saddWithTtl(
    key: string,
    values: string[],
    ttl: number,
  ): Promise<number> {
    if (!Number.isSafeInteger(ttl) || ttl <= 0) {
      throw new Error(`saddWithTtl requires a positive integer ttl in seconds, got ${ttl}`);
    }

    if (values.length === 0) {
      return 0;
    }

    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(key, ttl, client => client.sadd(key, values));
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to sadd with ttl in redis.', {
          exception: error?.toString(),
          key,
          valuesCount: values.length,
          ttl,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('SADD', performanceProfiler.duration);
    }
  }

  async sunionstore(
    destination: string,
    keys: string[],
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.sunionstore(destination, keys);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to sunionstore in redis.', {
          destination, keys,
          exception: error?.toString(),
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('SUNIONSTORE', performanceProfiler.duration);
    }
  }

  async smembers(
    key: string,
  ): Promise<string[]> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.smembers(key);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to smembers in redis.', {
          exception: error?.toString(),
          key,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('SMEMBERS', performanceProfiler.duration);
    }
  }

  /**
   * @deprecated As of Redis version 6.2.0, this command is regarded as deprecated. It can be replaced by ZRANGE with the REV argument when migrating or writing new code.
   */
  async zrevrange(
    setName: string,
    start: number,
    stop: number,
    withScores: boolean = false,
  ): Promise<string[]> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      if (withScores) {
        return await this.redis.zrevrange(setName, start, stop, 'WITHSCORES');
      }
      return await this.redis.zrevrange(setName, start, stop);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to zrevrange in redis.', {
          exception: error?.toString(),
          setName,
          start,
          stop,
          withScores,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZREVRANGE', performanceProfiler.duration);
    }
  }

  async zrangebyscore(
    setName: string,
    start: number | string,
    stop: number | string,
    options?: {
      withScores?: boolean,
    },
  ): Promise<string[]> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      if (options?.withScores) {
        return await this.redis.zrangebyscore(setName, start, stop, 'WITHSCORES');
      }

      return await this.redis.zrangebyscore(setName, start, stop);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to get zrangebyscore in redis.', {
          exception: error?.toString(),
          setName,
          start,
          stop,
          options,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZRANGEBYSCORE', performanceProfiler.duration);
    }
  }

  async zrange(
    setName: string,
    start: number | string,
    stop: number | string,
    options?: {
      order?: 'REV' | undefined,
      withScores?: boolean,
    },
  ): Promise<string[]> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      if (options?.order === 'REV') {
        if (options?.withScores) {
          return await this.redis.zrange(setName, start, stop, 'REV', 'WITHSCORES');
        }
        return await this.redis.zrange(setName, start, stop, 'REV');
      }

      if (options?.withScores) {
        return await this.redis.zrange(setName, start, stop, 'WITHSCORES');
      }

      return await this.redis.zrange(setName, start, stop);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to get zrange in redis.', {
          exception: error?.toString(),
          setName,
          start,
          stop,
          options,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZRANGE', performanceProfiler.duration);
    }
  }

  async zmscore(
    setName: string,
    ...args: string[]
  ): Promise<(string | null)[]> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.zmscore(setName, args);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to zmscore in redis.', {
          exception: error?.toString(),
          setName,
          args,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZMSCORE', performanceProfiler.duration);
    }
  }

  async scard(
    key: string,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.scard(key);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to scard in redis.', {
          exception: error?.toString(),
          key,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('SCARD', performanceProfiler.duration);
    }
  }

  async zcount(
    key: string,
    min: number | '-inf',
    max: number | '+inf',
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.zcount(key, min, max);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to get zcount in redis.', {
          exception: error?.toString(),
          key,
          min,
          max,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('ZCOUNT', performanceProfiler.duration);
    }
  }

  public defineCommand(
    name: string,
    definition: {
      lua: string;
      numberOfKeys?: number;
      readOnly?: boolean;
    },
  ): void {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return this.redis.defineCommand(name, definition);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to define command in redis.', {
          exception: error?.toString(),
          name,
          definition,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('DEFINECOMMAND', performanceProfiler.duration);
    }
  }

  public async executeCommand(name: string, ...args: (string | Buffer | number)[]): Promise<unknown> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      // @ts-ignore
      return await this.redis[name](args);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to execute custom command in redis.', {
          exception: error?.toString(),
          name,
          args,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration(name, performanceProfiler.duration);
    }
  }

  async rpush(key: string, items: any, ttl: number | null = null): Promise<void> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      if (items?.length > 0) {
        await this.withTtl<number>(key, ttl, client => client.rpush(key, items));
      }
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to rpush to redis.', {
          exception: error?.toString(),
          key,
        });
      }
      if (ttl != null) {
        throw error;
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('RPUSH', performanceProfiler.duration);
    }
  }

  /**
   * Wrapper over Redis List range operation.
   *
   * @param {string} key - The key where the list is stored.
   * @param {number} start - The offset of the first element to be returned. 0 means the first.
   * @param {number} stop - The offset of the last element to be returned. -1 means the last.
   * @returns The list values from the starting point to the stop point.
   */
  async lrange(key: string, start: number = 0, stop: number = -1): Promise<string[]> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.redis.lrange(key, start, stop);
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to execute lrange into redis.', {
          exception: error?.toString(),
          key,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('LRANGE', performanceProfiler.duration);
    }
  }

  async lpop(key: string): Promise<string[]> {
    const performanceProfiler = new PerformanceProfiler();
    const items: string[] = [];
    try {
      let item: string | null;
      while (item = await this.redis.lpop(key)) {
        items.push(item);
      }
    } catch (error) {

      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to lpop to redis.', {
          exception: error?.toString(),
          key,
        });
      }
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration('LPOP', performanceProfiler.duration);
    }
    return items;
  }

  /**
   * Converts a PTTL result (milliseconds; -1 no expiration, -2 missing key) to seconds.
   */
  private toRemainingTtl(pttl: unknown): number | undefined {
    return typeof pttl === 'number' && pttl >= 0 ? pttl / 1000 : undefined;
  }

  private buildInternalCreateValueFunc<T>(
    key: string,
    createValueFunc: () => Promise<T>,
  ): () => Promise<T> {
    return async () => {
      try {
        return await createValueFunc();
      } catch (error) {
        if (error instanceof Error) {
          this.logger.error('RedisCache - An error occurred while trying to load value.', {
            error: error?.toString(),
            key,
          });
        }
        throw error;
      }
    };
  }

  /**
   * Runs a write command, and when a positive ttl is given, runs it together with EXPIRE
   * in one MULTI/EXEC transaction, so the key can never be left without an expiration.
   * The expiration is applied on every write (sliding). Without a ttl (null or undefined), the command
   * runs alone and the key's current expiration is left unchanged. A ttl that is not a positive safe
   * integer (0, negative, fractional, a string) throws before writing.
   *
   * `write` must issue exactly one command on the client it receives: the redis client itself
   * without a ttl, or the MULTI transaction with a ttl.
   *
   * MULTI/EXEC has no rollback: when the command fails at execution time (for example WRONGTYPE),
   * EXPIRE still runs on the existing key. The error is thrown either way.
   */
  private async withTtl<T>(
    key: string,
    ttl: number | null | undefined,
    write: (client: Redis | ChainableCommander) => unknown,
  ): Promise<T> {
    if (ttl == null) {
      return await write(this.redis) as T;
    }

    if (!Number.isSafeInteger(ttl) || ttl <= 0) {
      throw new Error(`The ttl must be a positive integer number of seconds, got ${ttl}`);
    }

    const multi = this.redis.multi();
    write(multi);
    multi.expire(key, ttl);

    try {
      const [result] = await this.execOrThrow(multi);
      return result as T;
    } catch (error) {
      // the error of the write itself, as without a ttl
      if (error instanceof RedisTransactionError && error.errors.length > 0) {
        throw error.errors[0].error;
      }

      throw error;
    }
  }

  /**
   * Runs `commands` in one MULTI/EXEC. Throws a `RedisTransactionError` listing every failed command; Redis has no
   * rollback, so the others stay applied. A very large transaction delays every other client while it runs.
   */
  async multiOrThrow<TResults extends unknown[] = unknown[]>(commands: RedisCommand[]): Promise<TResults> {
    if (commands.length === 0) {
      return [] as unknown as TResults;
    }

    return await this.runCommand('MULTI', { commandsCount: commands.length, firstCommand: commands[0][0] }, () => this.execMultiOrThrow<TResults>(commands));
  }

  /** `multiOrThrow` without its log and metric, for the methods that log their failures themselves. */
  private async execMultiOrThrow<TResults extends unknown[] = unknown[]>(commands: RedisCommand[]): Promise<TResults> {
    if (commands.length === 0) {
      return [] as unknown as TResults;
    }

    // ioredis would fail on it with an unclear TypeError
    const commandNames: string[] = [];
    for (let index = 0; index < commands.length; index++) {
      const name = commands[index][0];
      if (typeof name !== 'string' || name === '') {
        throw new Error(`Redis command #${index} has no name`);
      }

      if (name !== name.toLowerCase()) {
        throw new Error(`Redis command #${index} '${name}' must be lowercase`);
      }

      commandNames.push(name.toUpperCase());
    }

    return await this.execOrThrow<TResults>(this.redis.multi(commands), commandNames);
  }

  private async execOrThrow<TResults extends unknown[] = unknown[]>(multi: ChainableCommander, commandNames: string[] = []): Promise<TResults> {
    let replies: [Error | null, unknown][] | null;
    try {
      replies = await multi.exec();
    } catch (error) {
      // EXECABORT: ioredis keeps the errors of the commands refused while queued, without their position. It also fills
      // previousErrors when the client stops waiting (commandTimeout), but then the commands may still have run.
      if (error instanceof Error && error.message.startsWith('EXECABORT')) {
        // none when EXEC itself is refused, e.g. out of memory only by then
        const previousErrors = (error as { previousErrors?: Error[] }).previousErrors ?? [];
        const causes = previousErrors.length > 0 ? previousErrors : [error];
        throw new RedisTransactionError(causes.map(cause => ({ error: cause })), [], true, commandNames.length);
      }

      throw error;
    }

    if (!replies) {
      throw new RedisTransactionError([], [], true, commandNames.length);
    }

    const results: unknown[] = new Array(replies.length);
    const errors: RedisCommandError[] = [];
    for (let index = 0; index < replies.length; index++) {
      const [error, result] = replies[index];
      if (error) {
        errors.push({ index, command: commandNames[index], error });
        results[index] = null;
      } else {
        results[index] = result;
      }
    }

    if (errors.length > 0) {
      throw new RedisTransactionError(errors, results, false, replies.length);
    }

    return results as TResults;
  }

  async pfadd(key: string, elements: string[]): Promise<number> {
    return await this.runCommand('PFADD', { key, elementsCount: elements.length }, () => this.redis.pfadd(key, elements as unknown as string)); // passed as one array, not spread: no call stack limit on large lists
  }

  async pfcount(keys: string | string[]): Promise<number> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    if (keyList.length === 0) {
      return 0;
    }

    return await this.runCommand('PFCOUNT', this.keysContext(keyList), () => this.redis.pfcount(keyList));
  }

  async pfmerge(destination: string, sourceKeys: string[]): Promise<void> {
    await this.runCommand('PFMERGE', { destination, ...this.keysContext(sourceKeys) }, () => this.redis.pfmerge(destination, sourceKeys));
  }

  async unlink(keys: string | string[]): Promise<number> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    if (keyList.length === 0) {
      return 0;
    }

    return await this.runCommand('UNLINK', this.keysContext(keyList), () => this.redis.unlink(keyList));
  }

  async exists(keys: string | string[]): Promise<number> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    if (keyList.length === 0) {
      return 0;
    }

    return await this.runCommand('EXISTS', this.keysContext(keyList), () => this.redis.exists(keyList));
  }

  async sscan(key: string, cursor: string | number, options?: { match?: string, count?: number }): Promise<[string, string[]]> {
    const args: (string | number)[] = [];
    if (options?.match) {
      args.push('MATCH', options.match);
    }
    if (options?.count !== undefined) {
      this.assertScanCount(options.count);
      args.push('COUNT', options.count);
    }

    return await this.runCommand('SSCAN', { key, cursor }, () => this.redis.sscan(key, cursor, ...(args as ['MATCH', string])));
  }

  private assertScanCount(count: number): void {
    if (!(Number.isSafeInteger(count) && count > 0)) {
      throw new Error(`Redis SCAN count must be a positive integer, got ${count}`);
    }
  }

  private keysContext(keys: string[]): Record<string, unknown> {
    return { keysCount: keys.length, firstKey: keys[0] };
  }

  private async runCommand<T>(name: string, context: Record<string, unknown>, command: () => Promise<T>): Promise<T> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await command();
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error(`An error occurred while trying to ${name.toLowerCase()} in redis.`, {
          exception: error?.toString(),
          ...context,
        });
      }
      throw error;
    } finally {
      performanceProfiler.stop();
      this.metricsService.setRedisDuration(name, performanceProfiler.duration);
    }
  }

  /**
   * @deprecated Use `multiOrThrow`: this returns `[error, result]` pairs and does not throw when a command fails, so a
   * failed write goes unnoticed unless every pair is checked.
   */
  asyncMulti = async (commands: any[]) => {
    const profiler = new PerformanceProfiler();
    const multi = this.redis.multi(commands);
    try {
      const data = await multi.exec();
      return data;
    } finally {
      profiler.stop();
      this.metricsService.setRedisDuration('MULTI', profiler.duration);
    }
  };

}
