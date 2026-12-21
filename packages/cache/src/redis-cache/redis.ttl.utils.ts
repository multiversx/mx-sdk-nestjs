/**
 * Whether Redis can store a key with this ttl in seconds: a positive integer. A string of digits is accepted too, since
 * a ttl read from an environment variable or an untyped config gets past the compiler; Redis refuses any other format,
 * e.g. `' 60 '` or `'1e2'`. Internal: not exported.
 */
export function isCacheableTtl(ttl: unknown): boolean {
  if (typeof ttl === 'string') {
    return /^[1-9]\d*$/.test(ttl) && Number.isSafeInteger(Number(ttl));
  }

  return Number.isSafeInteger(ttl) && (ttl as number) > 0;
}
