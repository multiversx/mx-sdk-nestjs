import { Logger } from "@nestjs/common";
import { MetricsService, CpuProfiler, PerformanceProfiler } from "@multiversx/sdk-nestjs-monitoring";
import { ContextTracker } from "./context.tracker";

export class Locker {
  private static lockSet: Set<string> = new Set();

  static async lock(key: string, func: () => Promise<void>, log: boolean = false): Promise<LockResult> {
    const logger = new Logger('Lock');

    if (Locker.lockSet.has(key)) {
      logger.log(`${key} is already running`);
      return LockResult.ALREADY_RUNNING;
    }

    Locker.lockSet.add(key);

    const profiler = new PerformanceProfiler();
    const cpuProfiler = log ? new CpuProfiler() : undefined;

    ContextTracker.assign({ origin: key });

    let result: LockResult;
    try {
      await func();
      result = LockResult.SUCCESS;
    } catch (error) {
      logger.error(`Error running ${key}`);
      logger.error(error);
      result = LockResult.ERROR;
    } finally {
      Locker.lockSet.delete(key);
    }

    profiler.stop();
    cpuProfiler?.stop(log ? `Running ${key}` : undefined);

    Locker.setJobResult(key, result === LockResult.SUCCESS ? 'success' : 'error', profiler.duration);

    return result;
  }

  /**
   * Job metrics are static and only exist once a `MetricsService` was created (not in unit tests): a metric failure
   * must neither crash the lock nor turn a successful job into an error.
   */
  private static setJobResult(key: string, result: 'success' | 'error', duration: number): void {
    try {
      MetricsService.setJobResult(key, result, duration);
    } catch {
      // ignored: a missing metric must not change the result of the job
    }
  }
}

export enum LockResult {
  SUCCESS = 'success',
  ALREADY_RUNNING = 'alreadyRunning',
  ERROR = 'error'
}
