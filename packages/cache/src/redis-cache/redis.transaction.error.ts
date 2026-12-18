/** A command of a redis transaction: its name followed by its arguments, e.g. `['set', 'key', 'value', 'EX', 60]`. */
export type RedisCommand = (string | number | Buffer)[];

export interface RedisCommandError {
  /** Position of the command in the transaction; unknown for a command refused while queued (EXECABORT). */
  index?: number;
  /** Name of the command, e.g. `SET`; unknown for a command refused while queued (EXECABORT). */
  command?: string;
  error: Error;
}

/**
 * Thrown by `RedisCacheService.multiOrThrow` when a transaction did not fully succeed. Redis has no rollback: unless
 * `aborted`, the commands that did not fail were applied. The first command error is also the `cause`.
 */
export class RedisTransactionError extends Error {
  constructor(
    /** Every failed command; empty when the transaction was aborted without a command error. */
    readonly errors: RedisCommandError[],
    /** The result of every command, `null` for the failed ones; empty when `aborted`. */
    readonly results: unknown[],
    /** `true` when no command ran: discarded with EXECABORT, or `exec` answered nothing. */
    readonly aborted: boolean,
    commandsCount: number,
  ) {
    super(RedisTransactionError.describe(errors, aborted, commandsCount), { cause: errors[0]?.error });
    this.name = 'RedisTransactionError';
  }

  private static describe(errors: RedisCommandError[], aborted: boolean, commandsCount: number): string {
    const first = errors[0];
    if (aborted) {
      return first ? `The redis transaction was aborted, no command ran: ${first.error.message}` : 'The redis transaction was aborted, no command ran';
    }

    const command = first?.command ? ` ${first.command}` : '';
    return `${errors.length} of ${commandsCount} commands failed in the redis transaction, first #${first?.index}${command}: ${first?.error.message}`;
  }
}
