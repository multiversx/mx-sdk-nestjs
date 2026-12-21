/** Codes of the axios and node errors of a request that got no answer. */
const NO_ANSWER_CODES = new Set([
  'ECONNABORTED', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE',
  'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'ERR_NETWORK',
]);

export interface RetryOptions {
  /** Whether a failure is retried; every failure by default. A failure that is not retried is thrown at once. */
  isRetryable?: (error: unknown) => boolean;
  /** Called before waiting `delay` milliseconds for retry number `retry` (1-based). If it throws, its error ends the retries. */
  onRetry?: (error: unknown, retry: number, delay: number) => void;
}

export class RetryUtils {
  /**
   * HTTP status of an error thrown by the sdk `ApiService`; `undefined` when there was no answer (timeout, network).
   * It is the 2xx of the answer when the connection broke or timed out while the body was being received.
   */
  static httpStatus(error: unknown): number | undefined {
    const status = (error as { status?: unknown } | undefined)?.status;
    return typeof status === 'number' ? status : undefined;
  }

  /**
   * A failure worth asking again: 429, 5xx, or a request that got no complete answer (timeout, refused or broken connection, DNS).
   * Any other error, e.g. a bug in the caller, is not retried.
   */
  static isTransientHttpError(error: unknown): boolean {
    const status = RetryUtils.httpStatus(error);
    if (status !== undefined && status >= 400) {
      return status === 429 || status >= 500;
    }

    const { code, name, message } = (error ?? {}) as { code?: unknown, name?: unknown, message?: unknown };
    if (typeof code !== 'string') {
      // an older `ApiService` gives no code
      return status === undefined && name === 'AxiosError';
    }

    // the second one: the connection broke or timed out after the headers; axios has no code of its own for it
    return NO_ANSWER_CODES.has(code) || (code === 'ERR_BAD_RESPONSE' && message === 'stream has been aborted');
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
