import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { RunFailure } from '@runs/domain/value-objects/run-failure.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';

const trimmedDetail = (detail: string | null | undefined): string | null => {
  const trimmed = detail?.trim();
  return !nonEmpty(trimmed) ? null : trimmed;
};

// A harness that exits at its provider's usage limit stopped for the account, not for its work (R10-36); one whose provider rejected the runner's credential never reached its agent (R11-P3-14).
const failureOf = (input: {
  readonly setupFailed?: boolean;
  readonly unfetched?: boolean;
  readonly usageLimited?: boolean;
  readonly credentialRejected?: boolean;
  readonly secretsNotAllowed?: boolean;
}): RunFailureCode => {
  if (input.setupFailed) {
    return input.unfetched ? 'unfetched' : 'unprepared';
  }
  // Egress refused the credential, so the provider never saw it.
  if (input.secretsNotAllowed) {
    return 'secrets-not-allowed';
  }
  if (input.credentialRejected) {
    return 'credential-rejected';
  }

  return input.usageLimited ? 'usage-limited' : 'exited';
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
    unfetched?: boolean;
    usageLimited?: boolean;
    credentialRejected?: boolean;
    secretsNotAllowed?: boolean;
    detail?: string | null;
  }): RunOutcome {
    return new RunOutcome(
      input.exitCode,
      input.failed ? RunFailure.of(failureOf(input)) : null,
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

  // The same failure, as the last of the attempts its retry allows.
  after(attempts: number): RunOutcome {
    return new RunOutcome(
      this.exitCode,
      this.failure,
      this.detail,
      this.stopped,
      attempts,
    );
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

  /** Whether its agent never exited, as far as its runner knows: its setup failed, a person stopped it before its agent started, or its agent could not start. One that crashed in the middle of its turn looks the same. */
  get agentNeverExited(): boolean {
    return this.exitCode.equals(ExitCode.notRun());
  }

  get succeeded(): boolean {
    return !this.failed;
  }

  get cancelled(): boolean {
    return this.failure?.cancelled ?? false;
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
