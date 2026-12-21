/**
 * Whether Redis can store a key with this ttl in seconds: a positive integer. A numeric string is accepted too, since a
 * ttl read from an environment variable or an untyped config gets past the compiler. Internal: not exported.
 */
export function isCacheableTtl(ttl: unknown): boolean {
  const seconds = Number(ttl);
  return Number.isSafeInteger(seconds) && seconds > 0;
}
