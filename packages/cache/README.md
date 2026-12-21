<a href="https://www.npmjs.com/package/@multiversx/sdk-nestjs-monitoring" target="_blank"><img src="https://img.shields.io/npm/v/@multiversx/sdk-nestjs-cache.svg" alt="NPM Version" /></a>

# MultiversX NestJS Microservice Cache Utilities

This package contains a set of utilities commonly used for caching purposes in the MultiversX Microservice ecosystem. 

## Installation

`sdk-nestjs-cache` is delivered via **npm** and it can be installed as follows:

```
npm install @multiversx/sdk-nestjs-cache
```

## Utility
The package exports **in memory cache service** and **remote cache service**.

## Table of contents
- [In Memory Cache](#in-memory-cache) - super fast in memory caching system based on [LRU cache](https://www.npmjs.com/package/lru-cache)
- [Redis Cache](#redis-cache) - Caching system based on [Redis](https://www.npmjs.com/package/@multiversx/sdk-nestjs-redis)
- [Cache Service](#cache-service) - MultiversX caching system which combines in-memory and Redis cache, forming a two-layer caching system

## In memory cache
In memory cache, available through `InMemoryCacheService`, is used to read and write data from and into the memory storage of your Node.js instance.


*Note that if you have multiple instances of your application you must sync local cache across all your instances.*

Let's take as an example a ConfigService that loads some non-crucial configuration from the database and can be cached for 10 seconds. 

Usage example: 
```typescript
import { Injectable } from '@nestjs/common';
import { InMemoryCacheService } from '@multiversx/sdk-nestjs-cache';

@Injectable()
export class ConfigService {
  constructor(
    private readonly inMemoryCacheService: InMemoryCacheService
  ){}

  async loadConfiguration(){
    return await this.inMemoryCacheService.getOrSet(
      'configurationKey',
      () => this.getConfigurationFromDb(),
      10, // 10 seconds
    )
  }

  private async getConfigurationFromDb(){
    // fetch configuration from db
  }
}
```
When the `.loadConfiguration()` method is called for the first time, the `.getConfigurationFromDb()` method will be executed and the value returned from it will be set in cache with `configurationKey` key. If another `.loadConfiguration()` call comes in 10 seconds interval, the data will be returned from cache and `.getConfigurationFromDb()` will not be executed again.

### Methods

#### `.get<T>(key: string): Promise<T | undefined>`

- **Parameters:**
  - `key`: The key of the item to retrieve from the cache.
- **Returns:** A `Promise` that resolves to the cached value or `undefined` if the key is not present.

#### `.getMany<T>(keys: string[]): Promise<(T | undefined)[]>`

- **Parameters:**
  - `keys`: An array of keys to retrieve from the cache.
- **Returns:** A `Promise` that resolves to an array of cached values corresponding to the provided keys.

#### `.set<T>(key: string, value: T, ttl: number, cacheNullable?: boolean): void`

- **Parameters:**
  - `key`: The key under which to store the value.
  - `value`: The value to store in the cache.
  - `ttl`: Time-to-live for the cached item in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`

#### `.setMany<T>(keys: string[], values: T[], ttl: number, cacheNullable?: boolean): Promise<void>`

- **Parameters:**
  - `keys`: An array of keys under which to store the values.
  - `values`: An array of values to store in the cache.
  - `ttl`: Time-to-live for the cached items in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`

#### `.delete(key: string): Promise<void>`

- **Parameters:**
  - `key`: The key of the item to delete from the cache.
- **Returns:** A `Promise` that resolves when the item is successfully deleted.

#### `.getOrSet<T>(key: string, createValueFunc: () => Promise<T>, ttl: number, cacheNullable?: boolean): Promise<T>`

- **Parameters:**
  - `key`: The key of the item to retrieve or create.
  - `createValueFunc`: A function that creates the value if the key is not present in the cache.
  - `ttl`: Time-to-live for the cached item in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`
- **Returns:** A `Promise` that resolves to the cached or newly created value.

#### `.setOrUpdate<T>(key: string, createValueFunc: () => Promise<T>, ttl: number, cacheNullable?: boolean): Promise<T>`

- **Parameters:**
  - `key`: The key of the item to update or create.
  - `createValueFunc`: A function that creates the new value for the key.
  - `ttl`: Time-to-live for the cached item in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`
- **Returns:** A `Promise` that resolves to the updated or newly created value.

## Redis Cache
Redis cache, available through `RedisCacheService`, is a caching system build ontop of Redis. It is used to share cache related information among multiple microservices.

Let's build the same config loader class but with data shared across multiple clusters using Redis. The implementation is almost identical since both `InMemoryCache` and `RedisCache` have similar class structure.

Usage example:

```typescript
import { Injectable } from '@nestjs/common';
import { RedisCacheService } from '@multiversx/sdk-nestjs-cache';

@Injectable()
export class ConfigService {
 constructor(
    private readonly redisCacheService: RedisCacheService,
  ){}

  async loadConfiguration(){
    return await this.redisCacheService.getOrSet(
      'configurationKey',
      () => this.getConfigurationFromDb(),
      10,
    );
  }

  private async getConfigurationFromDb(){
    // fetch configuration from db
  }
}

```
### Methods

#### `get<T>(key: string): Promise<T | undefined>`

- **Parameters:**
  - `key`: The key of the item to retrieve.
- **Returns:** A `Promise` that resolves to the cached value or `undefined` if the key is not found.

#### `getMany<T>(keys: string[]): Promise<(T | undefined | null)[]>`

- **Parameters:**
  - `keys`: An array of keys to retrieve.
- **Returns:** A `Promise` that resolves to an array of cached values corresponding to the input keys. Values may be `undefined` or `null` if not found.

#### `set<T>(key: string, value: T, ttl: number, cacheNullable?: boolean): void`

- **Parameters:**
  - `key`: The key under which to store the value.
  - `value`: The value to store in the cache.
  - `ttl`: Time-to-live for the cached item in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`

#### `setMany<T>(keys: string[], values: T[], ttl: number, cacheNullable?: boolean): void`

- **Parameters:**
  - `keys`: An array of keys for the items to update or create.
  - `values`: An array of values to set in the cache.
  - `ttl`: Time-to-live for the cached items in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`

#### `delete(key: string): void`

- **Parameters:**
  - `key`: The key of the item to delete.
- **Returns:** A `Promise` that resolves when the item is successfully deleted from the cache.

#### `getOrSet<T>(key: string, createValueFunc: () => Promise<T>, ttl: number, cacheNullable?: boolean): Promise<T>`

- **Parameters:**
  - `key`: The key of the item to retrieve or create.
  - `createValueFunc`: A function that creates the new value for the key.
  - `ttl`: Time-to-live for the cached item in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`

#### `getWithRemainingTtl<T>(key: string): Promise<{ value: T | undefined, remainingTtl: number | undefined }>`

- **Parameters:**
  - `key`: The key of the item to retrieve.
- **Returns:** A `Promise` that resolves to the cached value (or `undefined` if the key is not found) and its remaining time-to-live in seconds, read in a single round-trip. `remainingTtl` is `undefined` when the key is missing, has no expiration or its ttl could not be read.

#### `getManyWithRemainingTtl<T>(keys: string[]): Promise<{ values: (T | null)[], remainingTtls: (number | undefined)[] }>`

- **Parameters:**
  - `keys`: An array of keys to retrieve.
- **Returns:** A `Promise` that resolves to the cached values (`null` if not found) and their remaining time-to-live in seconds, aligned with the input keys and read in a single round-trip. On error, all keys are returned as not found.

#### `multiOrThrow<TResults>(commands: RedisCommand[]): Promise<TResults>`

- **Parameters:**
  - `commands`: The commands to run in one MULTI/EXEC, with lowercase names, e.g. `[['set', 'key', 'value', 'EX', 60], ['incr', 'counter']]`.
- **Returns:** A `Promise` that resolves to the result of every command. When any command fails, or the transaction is discarded (EXECABORT), it rejects with a `RedisTransactionError` with every failed command (`errors`), one entry per command in `results` (`null` for the failed ones, empty when `aborted`) and whether nothing ran (`aborted`). After an EXECABORT the `errors` have no `index` and no `command`: Redis does not say which commands it refused. Redis has no rollback: the commands that did not fail stay applied. Any other error, such as a lost connection or a client `commandTimeout`, is thrown as is: the commands may still run, even twice, since ioredis sends them again after a reconnect. Retrying is only safe for idempotent ones. It replaces the deprecated `asyncMulti`, which returns `[error, result]` pairs without throwing.

#### `saddWithTtl(key: string, values: string[], ttl: number): Promise<number>`

- **Parameters:**
  - `key`: The key of the set.
  - `values`: The values to add. Nothing is written when the list is empty.
  - `ttl`: Time-to-live in seconds, set in the same transaction as the write and refreshed on every write. Must be a positive integer.
- **Returns:** A `Promise` that resolves to the number of values added to the set.

#### Optional ttl on write methods

`increment`, `decrement`, `incrby`, `hset`, `hsetMany`, `hincrby`, `zadd`, `zincrby` and `rpush` accept an optional trailing `ttl` in seconds. When it is positive, the write and `EXPIRE` run in one `MULTI/EXEC` transaction, so the key can never be left without an expiration, and the expiration is refreshed on every write (sliding). Without a ttl (`null` or omitted), the command runs alone and the key's current expiration is left unchanged, so a new key is created without one. A ttl that is not a positive integer (`0`, negative, fractional, a string) throws before writing. Unlike `set`, which skips the write when the ttl is not a positive integer, these methods throw, since they cannot skip a write and still return its result. Redis transactions do not roll back: if the write fails at execution time (for example `WRONGTYPE`), `EXPIRE` still applies to the existing key.

**Note:** These are just some of the methods available in the `RedisCacheService` class.

## Cache Service
Cache service is using both [In Memory Cache](#in-memory-cache) and [Redis Cache](#redis-cache) to form a two-layer caching system.

Usage example:

```typescript
import { Injectable } from '@nestjs/common';
import { CacheService } from '@multiversx/sdk-nestjs-cache';

@Injectable()
export class ConfigService {
 constructor(
    private readonly cacheService: CacheService,
  ){}

  async loadConfiguration(){
    return await this.cacheService.getOrSet(
      'configurationKey',
      () => this.getConfigurationFromDb(),
      5, // in memory TTL
      10, // redis TTL
    );
  }

  private async getConfigurationFromDb(){
    // fetch configuration from db
  }
}
```

Whenever `.loadConfigurationMethod()` is called, the service will first look into the in memory cache if there is a value stored for the specified key and return it. If the value is not found in the in memory cache it will look for the same key in Redis cache and return it if found. If the value is not found in Redis, the `.getConfigurationFromDb()` method is called and the returned value is stored in memory for 5 seconds (the TTL provided in the third parameter) and in Redis for 10 seconds (the value provided in the fourth parameter).

*Note: we usually use smaller TTL for in memory cache because when it comes to in memory cache it takes longer to synchronize all instances and it is better to fall back to Redis and lose a bit of reading speed than to have inconsistent data.*

All methods from `CacheService` use the two layer caching system except the ones that contains `local` and `remote` in their name. Those methods refer strictly to in memory cache and Redis cache.

Examples:
- `.getLocal()`, `.setLocal()`, `.getOrSetLocal()` are the same methods as [In Memory Cache](#in-memory-cache) 
- `.getRemote()`, `.setRemove()`, `.getOrSetRemove()` are the same methods as [Redis Cache](#redis-cache) 

## Methods

#### `get<T>(key: string, options?: CacheGetOptions): Promise<T | undefined>`

- **Parameters:**
  - `key`: The key of the item to retrieve. The method first checks the local in-memory cache, and if not found, it retrieves the value from the Redis cache.
  - `options.setLocal` (optional): after a Redis hit, also keep the value in the in-memory cache. Default `false`.
  - `options.localTtl` (optional): in-memory ttl in seconds for `setLocal`, capped to the time the key still has to live in Redis. Default 6 seconds.
- **Returns:** A `Promise` that resolves to the cached value or `undefined` if the key is not found.

#### `getMany<T>(keys: string[]): Promise<(T | undefined)[]>`

- **Parameters:**
  - `keys`: An array of keys to retrieve. The method first checks the local in-memory cache, and for missing keys, it retrieves values from the Redis cache.
- **Returns:** A `Promise` that resolves to an array of cached values corresponding to the input keys. Values are `undefined` if not found, and also for a cached `null`.

#### `set<T>(key: string, value: T, ttl: number, cacheNullable?: boolean): Promise<void>`

- **Parameters:**
  - `key`: The key under which to store the value. The method sets the value in both the local in-memory cache and the Redis cache.
  - `value`: The value to store in the cache.
  - `ttl`: Time-to-live for the cached item in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`

#### `setMany<T>(keys: string[], values: T[], ttl: number, cacheNullable?: boolean): Promise<void>`

- **Parameters:**
  - `keys`: An array of keys for the items to update or create. The method sets values in both the local in-memory cache and the Redis cache.
  - `values`: An array of values to set in the cache.
  - `ttl`: Time-to-live for the cached items in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`

#### `delete(key: string): Promise<void>`

- **Parameters:**
  - `key`: The key of the item to delete. The method deletes the item from both the local in-memory cache and the Redis cache.
- **Returns:** A `Promise` that resolves when the item is successfully deleted from both caches.

#### `deleteMany(keys: string[]): Promise<void>`

- **Parameters:**
  - `keys`: An array of keys for the items to delete. The method deletes items from both the local in-memory cache and the Redis cache.
- **Returns:** A `Promise` that resolves when all items are successfully deleted from both caches.

#### `getOrSet<T>(key: string, createValueFunc: () => Promise<T>, ttl: number, cacheNullable?: boolean): Promise<T>`

- **Parameters:**
  - `key`: The key of the item to retrieve or create. The method first checks the local in-memory cache, and if not found, it retrieves the value from the Redis cache or creates it using the provided function. When the value is retrieved from the Redis cache, it is cached locally for at most the time it still has to live in Redis.
  - `createValueFunc`: A function that creates the new value for the key.
  - `ttl`: Time-to-live for the cached item in seconds.
  - `cacheNullable` (optional): If set to `false`, the method will not cache null or undefined values. Default: `true`

#### `setAddRemoteWithTtl(key: string, values: string[], ttl: number): Promise<number>`

- **Parameters:**
  - `key`: The key of the set in Redis.
  - `values`: The values to add. Nothing is written when the list is empty.
  - `ttl`: Time-to-live in seconds, set in the same transaction as the write and refreshed on every write. Must be a positive integer.
- **Returns:** A `Promise` that resolves to the number of values added to the set.

`incrementRemote`, `decrementRemote`, `zIncrementRemote`, `hashSetRemote`, `hashSetManyRemote` and `hashIncrementRemote` accept the same optional trailing `ttl` as the `RedisCacheService` write methods.

#### ... (and many more)

**Note:** These are just some of the methods available in the `CacheService` class. For a comprehensive list of methods and their descriptions, refer to the class implementation.