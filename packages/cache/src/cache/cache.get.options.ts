export interface CacheGetOptions {
  /**
   * After a Redis hit, keep the value in the in-memory cache too, for at most the time it still has to live in Redis.
   * Default `false`: `get` only reads.
   */
  setLocal?: boolean;
  /** In-memory ttl in seconds when `setLocal` is set, capped to the remaining Redis ttl. Default 6 seconds, like `refreshLocal`. */
  localTtl?: number;
}
