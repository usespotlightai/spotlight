import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { RunFailure } from '@runs/domain/value-objects/run-failure.vo';
import { UsageLimit } from '@runs/domain/value-objects/usage-limit.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';

const trimmedDetail = (detail: string | null | undefined): string | null => {
  const trimmed = detail?.trim();
  return !nonEmpty(trimmed) ? null : trimmed;
};

export class RunOutcome {
  private constructor(
    readonly exitCode: ExitCode,
    readonly failure: RunFailure | null,
    readonly detail: string | null,
    readonly stopped: boolean = false,
    readonly attempts: number | null = null,
  ) {
    if (attempts === null) {
      return;
    }
    if (!Number.isInteger(attempts) || attempts < 1) {
      throw new InconsistentStateError(
        'run outcome',
        'counts attempts that are not a positive whole number',
      );
    }
    if (!failure?.countsAttempts) {
      throw new InconsistentStateError(
        'run outcome',
        'counts attempts for a failure that is not the end of repeated attempts',
      );
    }
  }

  static of(input: {
    exitCode: ExitCode;
    failed: boolean;
    setupFailed?: boolean;
    detail?: string | null;
  }): RunOutcome {
    return new RunOutcome(
      input.exitCode,
      input.failed
        ? RunFailure.of(input.setupFailed ? 'unprepared' : 'exited')
        : null,
      trimmedDetail(input.detail),
    );
  }

  static rehydrate(input: {
    exitCode: ExitCode;
    failure: RunFailure | null;
    detail: string | null;
    stopped: boolean;
    attempts: number | null;
  }): RunOutcome {
    return new RunOutcome(
      input.exitCode,
      input.failure,
      input.detail,
      input.stopped,
      input.attempts,
    );
  }

  static refused(
    reasons: readonly { readonly description: string }[],
  ): RunOutcome {
    return RunOutcome.failedWith(
      'refused',
      reasons.map((each) => each.description.trim()).join(' '),
    );
  }

  static unprovisioned(
    failure: { readonly description: string },
    attempts: number,
  ): RunOutcome {
    return RunOutcome.failedWith(
      'unprovisioned',
      failure.description,
      attempts,
    );
  }

  static unanswered(because: string, tries: number): RunOutcome {
    return RunOutcome.failedWith('start-gate-unanswered', because, tries);
  }

  static lost(attempts: number): RunOutcome {
    return RunOutcome.failedWith('runner-lost', null, attempts);
  }

  static timedOut(attempts: number): RunOutcome {
    return RunOutcome.failedWith('timed-out', null, attempts);
  }

  static cancelled(reason: string): RunOutcome {
    return RunOutcome.failedWith('cancelled', reason);
  }

  static stopped(exitCode: ExitCode): RunOutcome {
    return new RunOutcome(exitCode, null, null, true);
  }

  private static failedWith(
    code: RunFailureCode,
    detail: string | null,
    attempts: number | null = null,
  ): RunOutcome {
    return new RunOutcome(
      ExitCode.notRun(),
      RunFailure.of(code),
      detail,
      false,
      attempts,
    );
  }

  get handsOver(): boolean {
    return !this.failed && !this.stopped;
  }

  get failed(): boolean {
    return this.failure !== null;
  }

  get succeeded(): boolean {
    return !this.failed;
  }

  get cancelled(): boolean {
    return this.failure?.cancelled ?? false;
  }

  // The usage limit that the harness reported when the agent's turn failed, or null. Only an exited run carries the harness error as its detail: the other failures are Spotlight's or the runner's own.
  usageLimitAt(now: Date): UsageLimit | null {
    return this.failure?.code === 'exited'
      ? UsageLimit.foundIn(this.detail, now)
      : null;
  }

  equals(other: RunOutcome): boolean {
    return (
      this.exitCode.equals(other.exitCode) &&
      (this.failure?.code ?? null) === (other.failure?.code ?? null) &&
      this.detail === other.detail &&
      this.stopped === other.stopped &&
      this.attempts === other.attempts
    );
  }
}
