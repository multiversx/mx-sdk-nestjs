/**
 * A value kept parsed in process memory for `ttlSeconds`, unlike the in-memory cache, which JSON-parses its value
 * on every hit. Meant for hot values read per request or per event, together with lookup maps built from them.
 * Concurrent loads share one call; an undefined load result and a failed load are not kept.
 * The value is shared between callers: they must not mutate it.
 */
export class LocalMemo<T> {
  private entry: { value: T, expiresAt: number } | undefined;
  private pending: Promise<T | undefined> | undefined;
  private generation = 0;

  constructor(private readonly ttlSeconds: number) { }

  /** The kept value while it is fresh, else the result of `load` (shared with the calls made while it runs). */
  async get(load: () => Promise<T | undefined>): Promise<T | undefined> {
    if (this.entry && this.entry.expiresAt > Date.now()) {
      return this.entry.value;
    }

    this.pending ??= this.load(load);
    return await this.pending;
  }

  /**
   * Forgets the kept value: the next `get` loads again. A load already running is not cancelled, but its result is
   * not kept, and calls made after `clear` do not share it, so a value read before a write is not served after it.
   */
  clear(): void {
    this.generation++;
    this.entry = undefined;
    this.pending = undefined;
  }

  private load(load: () => Promise<T | undefined>): Promise<T | undefined> {
    const generation = this.generation;

    let loading: Promise<T | undefined>;
    try {
      loading = load();
    } catch (error) {
      loading = Promise.reject(error);
    }

    // `then` / `finally` callbacks always run later, so `pending` is assigned first even when `load` throws synchronously
    return loading
      .then(value => {
        if (generation === this.generation) {
          this.entry = value === undefined ? undefined : { value, expiresAt: Date.now() + this.ttlSeconds * 1000 };
        }
        return value;
      })
      .finally(() => {
        // after a clear, `pending` belongs to a newer load
        if (generation === this.generation) {
          this.pending = undefined;
        }
      });
  }
}
