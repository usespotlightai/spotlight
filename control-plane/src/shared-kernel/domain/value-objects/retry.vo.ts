import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

export class Retry {
  private constructor(
    readonly maxAttempts: number,
    readonly initialDelayMs: number,
    readonly maxDelayMs: number,
  ) {}

  static never(): Retry {
    return new Retry(1, 0, 0);
  }

  static backoff(input: {
    maxAttempts: number;
    initialDelayMs: number;
    maxDelayMs: number;
  }): Retry {
    if (!Number.isInteger(input.maxAttempts) || input.maxAttempts < 2) {
      throw new InconsistentStateError(
        'retry',
        `must allow at least one more attempt, not ${input.maxAttempts} in all`,
      );
    }

    Retry.guardDelays(input);

    return new Retry(input.maxAttempts, input.initialDelayMs, input.maxDelayMs);
  }

  // It retries for as long as the work keeps failing.
  static unlimited(input: {
    initialDelayMs: number;
    maxDelayMs: number;
  }): Retry {
    Retry.guardDelays(input);

    return new Retry(
      Number.POSITIVE_INFINITY,
      input.initialDelayMs,
      input.maxDelayMs,
    );
  }

  private static guardDelays(input: {
    initialDelayMs: number;
    maxDelayMs: number;
  }): void {
    if (input.initialDelayMs < 0 || input.maxDelayMs < input.initialDelayMs) {
      throw new InconsistentStateError(
        'retry',
        `cannot wait from ${input.initialDelayMs}ms up to ${input.maxDelayMs}ms`,
      );
    }
  }

  get allowsRetry(): boolean {
    return this.maxAttempts > 1;
  }

  exhaustedAfter(attempts: number): boolean {
    return attempts >= this.maxAttempts;
  }

  nextAttemptAt(attempts: number, now: Date): Date | null {
    return this.exhaustedAfter(attempts) ? null : this.waitedOut(attempts, now);
  }

  // When an unlimited retry tries again: it is never exhausted.
  nextUnlimitedAttemptAt(attempts: number, now: Date): Date {
    if (this.maxAttempts !== Number.POSITIVE_INFINITY) {
      throw new InconsistentStateError(
        'retry',
        `is exhausted after ${this.maxAttempts} attempts, so it may not try again`,
      );
    }

    return this.waitedOut(attempts, now);
  }

  private waitedOut(attempts: number, now: Date): Date {
    const wait = Math.min(
      this.initialDelayMs * 2 ** (Math.max(attempts, 1) - 1),
      this.maxDelayMs,
    );

    return new Date(now.getTime() + wait);
  }

  equals(other: Retry): boolean {
    return (
      this.maxAttempts === other.maxAttempts &&
      this.initialDelayMs === other.initialDelayMs &&
      this.maxDelayMs === other.maxDelayMs
    );
  }
}
