import { Logger } from "@nestjs/common";
import { MetricsService } from "@multiversx/sdk-nestjs-monitoring";
import { Locker, LockResult } from "../../src/utils/locker";

describe('Locker', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => { });
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => { });
  });

  afterEach(() => jest.restoreAllMocks());

  it('runs the job without a MetricsService instance and reports success', async () => {
    const job = jest.fn().mockResolvedValue(undefined);

    await expect(Locker.lock('locker-success', job)).resolves.toBe(LockResult.SUCCESS);
    expect(job).toHaveBeenCalledTimes(1);
  });

  it('keeps the job result when the metric fails', async () => {
    const setJobResult = jest.spyOn(MetricsService, 'setJobResult').mockImplementation(() => { throw new Error('metric'); });

    await expect(Locker.lock('locker-metric', () => Promise.resolve())).resolves.toBe(LockResult.SUCCESS);
    expect(setJobResult).toHaveBeenCalledTimes(1);
    expect(setJobResult).toHaveBeenCalledWith('locker-metric', 'success', expect.any(Number));
  });

  it('reports an error for a failing job without throwing', async () => {
    await expect(Locker.lock('locker-error', () => Promise.reject(new Error('boom')))).resolves.toBe(LockResult.ERROR);
  });

  it('refuses a second run while the first is running, and releases the lock afterwards', async () => {
    let finish!: () => void;
    const first = Locker.lock('locker-busy', () => new Promise<void>(resolve => { finish = resolve; }));

    await expect(Locker.lock('locker-busy', () => Promise.resolve())).resolves.toBe(LockResult.ALREADY_RUNNING);
    finish();
    await expect(first).resolves.toBe(LockResult.SUCCESS);
    await expect(Locker.lock('locker-busy', () => Promise.resolve())).resolves.toBe(LockResult.SUCCESS);
  });
});
