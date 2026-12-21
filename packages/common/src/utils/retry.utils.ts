/** Codes of the axios and node errors of a request that got no answer. */
const NO_ANSWER_CODES = new Set([
  'ECONNABORTED', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE',
  'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'ERR_NETWORK',
]);

export interface RetryOptions {
  /** Whether a failure is retried; every failure by default. A failure that is not retried is thrown at once. */
  isRetryable?: (error: unknown) => boolean;
  /** Called before waiting `delay` milliseconds for retry number `retry` (1-based). */
  onRetry?: (error: unknown, retry: number, delay: number) => void;
}

export class RetryUtils {
  /** HTTP status of an error thrown by the sdk `ApiService`; `undefined` when there was no answer (timeout, network). */
  static httpStatus(error: unknown): number | undefined {
    const status = (error as { status?: unknown } | undefined)?.status;
    return typeof status === 'number' ? status : undefined;
  }

  /**
   * A failure worth asking again: 429, 5xx, or a request that got no answer (timeout, refused or reset connection, DNS).
   * Any other error, e.g. a bug in the caller, is not retried.
   */
  static isTransientHttpError(error: unknown): boolean {
    const status = RetryUtils.httpStatus(error);
    if (status === undefined) {
      const { code, name } = (error ?? {}) as { code?: unknown, name?: unknown };
      // axios keeps the name of the socket error it wraps ('Error'); an older `ApiService` gives no code
      return typeof code === 'string' ? NO_ANSWER_CODES.has(code) : name === 'AxiosError';
    }

    return status === 429 || status >= 500;
  }

  static sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Runs `fn`; after a retryable failure, waits the next of `delays` (milliseconds) and runs it again.
   * When the delays run out, the last error is thrown: at most `delays.length + 1` attempts.
   */
  static async withRetry<T>(fn: () => Promise<T>, delays: readonly number[], { isRetryable = () => true, onRetry }: RetryOptions = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (error) {
        const delay = delays[attempt];
        if (delay === undefined || !isRetryable(error)) {
          throw error;
        }

        onRetry?.(error, attempt + 1, delay);
        await RetryUtils.sleep(delay);
      }
    }
  }
}
