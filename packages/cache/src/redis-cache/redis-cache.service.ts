import Redis from 'ioredis';
import { Inject, Injectable } from '@nestjs/common';
import { MetricsService, PerformanceProfiler } from '@multiversx/sdk-nestjs-monitoring';
import { OriginLogger } from '@multiversx/sdk-nestjs-common';
import { REDIS_CLIENT_TOKEN } from '@multiversx/sdk-nestjs-redis';

@Injectable()
export class RedisCacheService {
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

    if (typeof ttl === 'number' && ttl <= 0) {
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

  async setMany<T>(
    keys: string[],
    values: T[],
    ttl: number,
    cacheNullable: boolean = true,
  ): Promise<void> {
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
      await this.asyncMulti(commands);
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
      const stream = this.redis.scanStream({
        match: keyPattern,
        count: 10,
      });
      const dels: [][] = await new Promise((resolve, reject) => {
        let delKeys: [][] = [];
        stream.on('data', function (resultKeys) {
          delKeys = [...delKeys, ...resultKeys.map((key: string) => ['del', key])];
        });
        stream.on('end', () => {
          resolve(delKeys);
        });
        stream.on('error', (err) => {
          reject(err);
        });
      });

      await this.asyncMulti(dels);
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

  async scan(pattern: string): Promise<string[]> {
    const found: string[] = [];
    let cursor = '0';
    do {
      const reply = await this.redis.scan(cursor, 'MATCH', pattern);

      cursor = reply[0];
      found.push(...reply[1]);
    } while (cursor !== '0');

    return found;
  }

  /**
   * Increments the number stored at the key by one.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
  async increment(
    key: string,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(key, ttl, ['incr', key], () => this.redis.incr(key));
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

  /**
   * Increments the number stored at the key by the given value.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
  async incrby(
    key: string,
    value: number | string,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(key, ttl, ['incrby', key, value], () => this.redis.incrby(key, value));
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

  /**
   * Decrements the number stored at the key by one.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
  async decrement(
    key: string,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(key, ttl, ['decr', key], () => this.redis.decr(key));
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

  /**
   * Sets a field of the hash to the JSON serialized value.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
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
      const serialized = JSON.stringify(value);
      return await this.withTtl<number>(hash, ttl, ['hset', hash, field, serialized], () => this.redis.hset(hash, field, serialized));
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

  /**
   * Sets several fields of the hash to their JSON serialized values.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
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
      const flatFieldsValues = [...hashMap.entries()].flat();
      return await this.withTtl<number>(hash, ttl, ['hset', hash, ...flatFieldsValues], () => this.redis.hset(hash, hashMap));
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

  /**
   * Increments the number stored in a field of the hash by the given value.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
  async hincrby(
    hash: string,
    field: string,
    value: number | string,
    ttl: number | null = null,
  ): Promise<number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(hash, ttl, ['hincrby', hash, field, value], () => this.redis.hincrby(hash, field, value));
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

  /**
   * Adds a member with the given score to the sorted set.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
  async zadd(
    key: string,
    member: string,
    value: number,
    options: string[] = [],
    ttl: number | null = null,
  ): Promise<string | number> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<string | number>(key, ttl, ['zadd', key, ...options, value, member], () => this.redis.zadd(key, ...options, value, member));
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

  /**
   * Increments the score of a member of the sorted set.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
  async zincrby(
    key: string,
    member: string,
    increment: number,
    ttl: number | null = null,
  ): Promise<string> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<string>(key, ttl, ['zincrby', key, increment, member], () => this.redis.zincrby(key, increment, member));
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
   * @param ttl - The ttl in seconds, applied on every call (sliding expiration). Must be a positive integer.
   * @returns The number of values that were added to the set.
   */
  async saddWithTtl(
    key: string,
    values: string[],
    ttl: number,
  ): Promise<number> {
    if (!Number.isInteger(ttl) || ttl <= 0) {
      throw new Error(`saddWithTtl requires a positive integer ttl in seconds, got ${ttl}`);
    }

    if (values.length === 0) {
      return 0;
    }

    const performanceProfiler = new PerformanceProfiler();
    try {
      return await this.withTtl<number>(key, ttl, ['sadd', key, ...values], () => this.redis.sadd(key, ...values));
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

  /**
   * Appends the items to the list. Errors are logged and not thrown.
   *
   * @param ttl - Optional ttl in seconds. When positive, it is set in the same transaction as the write
   * and refreshed on every call. `null`, `0` or a negative value leave the key's current expiration unchanged,
   * so a new key is created without one.
   */
  async rpush(key: string, items: any, ttl: number | null = null): Promise<void> {
    const performanceProfiler = new PerformanceProfiler();
    try {
      if (items?.length > 0) {
        await this.withTtl<number>(key, ttl, ['rpush', key, items], () => this.redis.rpush(key, items));
      }
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('An error occurred while trying to rpush to redis.', {
          exception: error?.toString(),
          key,
        });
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
   * The expiration is applied on every call (sliding). Without a ttl, the command runs alone
   * and the key's current expiration is left unchanged.
   *
   * MULTI/EXEC has no rollback: when the command fails at execution time (for example WRONGTYPE),
   * EXPIRE still runs on the existing key. The error is thrown either way.
   */
  private async withTtl<T>(
    key: string,
    ttl: number | null | undefined,
    command: [string, ...any[]],
    runWithoutTtl: () => Promise<T>,
  ): Promise<T> {
    if (typeof ttl !== 'number' || ttl <= 0) {
      return await runWithoutTtl();
    }

    if (!Number.isInteger(ttl)) {
      throw new Error(`The ttl must be an integer number of seconds, got ${ttl}`);
    }

    const results = await this.redis.multi([command, ['expire', key, ttl]]).exec();
    if (!results) {
      throw new Error('The redis transaction was aborted');
    }

    for (const [error] of results) {
      if (error) {
        throw error;
      }
    }

    return results[0][1] as T;
  }

  asyncMulti = async (commands: any[]) => {
    const profiler = new PerformanceProfiler();
    const multi = this.redis.multi(commands);
    try {
      const data = await multi.exec();
      return data;
    } finally {
      this.metricsService.setRedisDuration('MULTI', profiler.duration);
    }
  };

}
