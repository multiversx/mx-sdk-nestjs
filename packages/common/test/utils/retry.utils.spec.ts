import { RetryUtils } from "../../src/utils/retry.utils";

describe('RetryUtils', () => {
  afterEach(() => jest.useRealTimers());

  it('returns the first success without waiting', async () => {
    const fn = jest.fn().mockResolvedValue('ok');

    await expect(RetryUtils.withRetry(fn, [100])).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries after each configured delay, then throws the last error', async () => {
    jest.useFakeTimers();
    const fn = jest.fn().mockRejectedValueOnce(new Error('1')).mockRejectedValueOnce(new Error('2')).mockRejectedValueOnce(new Error('3'));
    const onRetry = jest.fn();

    const promise = RetryUtils.withRetry(fn, [100, 200], { onRetry });
    const assertion = expect(promise).rejects.toThrow('3');
    await jest.advanceTimersByTimeAsync(99);
    expect(fn).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(200);
    await assertion;

    expect(fn).toHaveBeenCalledTimes(3);
    expect(onRetry.mock.calls.map(([error, retry, delay]) => [error.message, retry, delay])).toEqual([['1', 1, 100], ['2', 2, 200]]);
  });

  it('succeeds on a later attempt', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce('ok');

    await expect(RetryUtils.withRetry(fn, [0])).resolves.toBe('ok');
  });

  it('throws at once when the predicate refuses the error', async () => {
    const fn = jest.fn().mockRejectedValue({ status: 404 });

    await expect(RetryUtils.withRetry(fn, [0, 0], { isRetryable: RetryUtils.isTransientHttpError })).rejects.toEqual({ status: 404 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('classifies http errors', () => {
    expect(RetryUtils.httpStatus({ status: 429 })).toBe(429);
    expect(RetryUtils.httpStatus(new Error('timeout'))).toBeUndefined();
    expect(RetryUtils.isTransientHttpError({ status: 503 })).toBe(true);
    expect(RetryUtils.isTransientHttpError({ status: 429 })).toBe(true);
    expect(RetryUtils.isTransientHttpError({ name: 'AxiosError', message: 'timeout of 1000ms exceeded' })).toBe(true);
    expect(RetryUtils.isTransientHttpError(new TypeError('x is undefined'))).toBe(false);
    expect(RetryUtils.isTransientHttpError({ status: 400 })).toBe(false);
    expect(RetryUtils.isTransientHttpError(undefined)).toBe(false);
  });

  it.each(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ECONNABORTED'])('a request without an answer (%s) is transient whatever its name', (code) => {
    expect(RetryUtils.isTransientHttpError({ name: 'Error', code })).toBe(true);
  });

  it('an axios error on an answer that was received is not transient', () => {
    expect(RetryUtils.isTransientHttpError({ name: 'AxiosError', code: 'ERR_BAD_RESPONSE' })).toBe(false);
  });
});
