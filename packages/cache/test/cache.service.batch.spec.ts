import { CacheService } from '../src/cache/cache.service';
import { InMemoryCacheService } from '../src/in-memory-cache/in-memory-cache.service';
import { RedisCacheService } from '../src/redis-cache/redis-cache.service';

describe('CacheService batch writes', () => {
  let redisCacheService: jest.Mocked<Pick<RedisCacheService, 'multiOrThrow' | 'getMany'>>;
  let cacheService: CacheService;

  beforeEach(() => {
    redisCacheService = {
      multiOrThrow: jest.fn().mockResolvedValue([]),
      getMany: jest.fn(),
    };
    // no additional options: `processTtl` is not configured, as with the default `RedisCacheModuleOptions`
    cacheService = new CacheService({} as any, new InMemoryCacheService(), redisCacheService as unknown as RedisCacheService);
  });

  it('batchSet writes every key with its own ttl, past the first 25 keys too', async () => {
    const keys = Array.from({ length: 30 }, (_, index) => `batch-set-${index}`);
    const values = keys.map((_, index) => index);
    const ttls = keys.map((_, index) => 100 + index);

    await cacheService.batchSet(keys, values, ttls, false, false);

    expect(redisCacheService.multiOrThrow).toHaveBeenCalledWith(keys.map((key, index) => ['set', key, String(index), 'ex', 100 + index]));
  });

  it('batchSet skips the keys whose ttl is not positive', async () => {
    await cacheService.batchSet(['a', 'b', 'c', 'd'], [1, 2, 3, 4], [60, NaN, 0, -1], false, false);

    expect(redisCacheService.multiOrThrow).toHaveBeenCalledWith([['set', 'a', '1', 'ex', 60]]);
  });

  it('batchProcessChunk caches the truthy results and skips the falsy ones without a processTtl', async () => {
    redisCacheService.getMany.mockResolvedValue([null, null, null]);
    const handler = jest.fn(async (value: number) => value);

    await expect(cacheService.batchProcessChunk([5, 0, 7], value => `batch-process-${value}`, handler, 60)).resolves.toEqual([5, 0, 7]);

    expect(handler).toHaveBeenCalledTimes(3);
    const sets = redisCacheService.multiOrThrow.mock.calls[0][0] as unknown[][];
    expect(sets.map(command => command[1])).toEqual(['batch-process-5', 'batch-process-7']);
  });
});
