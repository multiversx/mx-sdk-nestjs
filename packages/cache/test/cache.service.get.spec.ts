import { CacheService } from '../src/cache/cache.service';
import { InMemoryCacheService } from '../src/in-memory-cache/in-memory-cache.service';
import { RedisCacheService } from '../src/redis-cache/redis-cache.service';

describe('CacheService get and getMany', () => {
  let inMemoryCacheService: InMemoryCacheService;
  let redisCacheService: jest.Mocked<Pick<RedisCacheService, 'get' | 'getMany' | 'getWithRemainingTtl'>>;
  let cacheService: CacheService;

  beforeEach(() => {
    inMemoryCacheService = new InMemoryCacheService();
    redisCacheService = {
      get: jest.fn(),
      getMany: jest.fn(),
      getWithRemainingTtl: jest.fn(),
    };
    cacheService = new CacheService(undefined as any, inMemoryCacheService, redisCacheService as unknown as RedisCacheService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('get', () => {
    it.each([0, false, '', null])('returns the in-memory value %p without reading redis', async (value) => {
      const key = `get-local-falsy-${String(value)}`;
      inMemoryCacheService.set(key, value, 60);

      await expect(cacheService.get(key)).resolves.toBe(value);
      expect(redisCacheService.get).not.toHaveBeenCalled();
    });

    it('reads redis without filling the in-memory cache by default', async () => {
      redisCacheService.get.mockResolvedValue('remote');
      const setLocal = jest.spyOn(inMemoryCacheService, 'set');

      await expect(cacheService.get('get-remote-default')).resolves.toBe('remote');
      expect(setLocal).not.toHaveBeenCalled();
      expect(redisCacheService.getWithRemainingTtl).not.toHaveBeenCalled();
    });

    it('fills the in-memory cache with setLocal, capped to the remaining redis ttl', async () => {
      redisCacheService.getWithRemainingTtl.mockResolvedValue({ value: 'remote', remainingTtl: 3 });
      const setLocal = jest.spyOn(inMemoryCacheService, 'set');

      await expect(cacheService.get('get-set-local-capped', { setLocal: true, localTtl: 60 })).resolves.toBe('remote');
      expect(setLocal).toHaveBeenCalledWith('get-set-local-capped', 'remote', 3, true);
      expect(redisCacheService.get).not.toHaveBeenCalled();
    });

    it('uses the default local ttl of 6 seconds with setLocal when no localTtl is given', async () => {
      redisCacheService.getWithRemainingTtl.mockResolvedValue({ value: 0, remainingTtl: undefined });
      const setLocal = jest.spyOn(inMemoryCacheService, 'set');

      await expect(cacheService.get('get-set-local-default-ttl', { setLocal: true })).resolves.toBe(0);
      expect(setLocal).toHaveBeenCalledWith('get-set-local-default-ttl', 0, 6, true);
    });

    it('does not fill the in-memory cache on a redis miss or an expiring key', async () => {
      const setLocal = jest.spyOn(inMemoryCacheService, 'set');
      redisCacheService.getWithRemainingTtl.mockResolvedValueOnce({ value: undefined, remainingTtl: undefined });
      redisCacheService.getWithRemainingTtl.mockResolvedValueOnce({ value: 'remote', remainingTtl: 0 });

      await expect(cacheService.get('get-set-local-missing', { setLocal: true })).resolves.toBeUndefined();
      await expect(cacheService.get('get-set-local-expiring', { setLocal: true })).resolves.toBe('remote');
      expect(setLocal).not.toHaveBeenCalled();
    });
  });

  describe('getMany', () => {
    it('keeps falsy in-memory and redis values, and maps a redis null to undefined', async () => {
      inMemoryCacheService.set('get-many-a', 0, 60);
      inMemoryCacheService.set('get-many-b', false, 60);
      redisCacheService.getMany.mockResolvedValue(['', 0, null]);

      const values = await cacheService.getMany(['get-many-a', 'get-many-b', 'get-many-c', 'get-many-d', 'get-many-e']);

      expect(values).toEqual([0, false, '', 0, undefined]);
      expect(redisCacheService.getMany).toHaveBeenCalledWith(['get-many-c', 'get-many-d', 'get-many-e']);
    });

    it('returns undefined for a null cached in memory, as for one in redis, without reading redis', async () => {
      inMemoryCacheService.set('get-many-null', null, 60);
      redisCacheService.getMany.mockResolvedValue([]);

      await expect(cacheService.getMany(['get-many-null'])).resolves.toEqual([undefined]);
      expect(redisCacheService.getMany).toHaveBeenCalledWith([]);
    });
  });
});
