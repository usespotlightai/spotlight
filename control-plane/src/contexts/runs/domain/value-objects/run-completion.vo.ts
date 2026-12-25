import { InvalidRunOutcomeError } from '@runs/domain/exceptions/invalid-run-outcome.error';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const RUN_COMPLETION_OUTCOMES = [
  'ended',
  'failed',
  'setup-failed',
  'timed-out',
  'stopped',
] as const;

export type RunCompletionOutcome = (typeof RUN_COMPLETION_OUTCOMES)[number];

const OUTCOMES_WITH_A_MESSAGE: readonly RunCompletionOutcome[] = [
  'failed',
  'setup-failed',
  'timed-out',
];

const OUTCOMES_BEFORE_THE_AGENT_REPORTS: readonly RunCompletionOutcome[] = [
  'setup-failed',
  'timed-out',
];

interface Reported {
  readonly outcome?: string;
  readonly exitCode: number;
  readonly message?: string | null;
  // Its harness's message says the model provider turned the runner's account away at a usage limit (R10-36).
  readonly usageLimited?: boolean;
  // Its harness's message says the model provider rejected the runner's credential (R11-P3-14).
  readonly credentialRejected?: boolean;
  // Its harness's message says egress turned its sandbox away.
  readonly refusedByEgress?: boolean;
  // Its runner's message says a fetch or clone failed for a reason that passes (R11-P3-1, R11-P3-63).
  readonly unfetched?: boolean;
  readonly handover?: object | null;
  readonly sessionId?: string | null;
  readonly heads?: readonly object[];
}

const knownOutcome = (outcome: string | undefined): RunCompletionOutcome => {
  const known = RUN_COMPLETION_OUTCOMES.find((each) => each === outcome);

  if (!known) {
    throw new InvalidRunOutcomeError(
      `${outcome ?? 'missing'} is not one of ${RUN_COMPLETION_OUTCOMES.join(', ')}`,
    );
  }

  return known;
};

const reportsWork = (reported: Reported): boolean =>
  (reported.handover !== undefined && reported.handover !== null) ||
  nonEmpty(reported.sessionId) ||
  (reported.heads?.length ?? 0) > 0;

export class RunCompletion {
  private constructor(
    readonly outcome: RunCompletionOutcome,
    readonly exitCode: ExitCode,
    readonly message: string | null,
    private readonly usageLimited: boolean,
    private readonly credentialRejected: boolean,
    private readonly refusedByEgress: boolean,
    private readonly unfetched: boolean,
  ) {}

  static of(reported: Reported): RunCompletion {
    const outcome = knownOutcome(reported.outcome);
    const exitCode = ExitCode.of(reported.exitCode);
    const message = nonEmpty(reported.message) ? reported.message : null;

    if (outcome === 'ended' && !exitCode.equals(ExitCode.clean())) {
      throw new InvalidRunOutcomeError(
        `ended needs exit code 0, not ${exitCode.value}`,
      );
    }
    if (outcome === 'failed' && exitCode.equals(ExitCode.clean())) {
      throw new InvalidRunOutcomeError(
        'failed needs an exit code other than 0',
      );
    }
    if (
      OUTCOMES_BEFORE_THE_AGENT_REPORTS.includes(outcome) &&
      !exitCode.equals(ExitCode.notRun())
    ) {
      throw new InvalidRunOutcomeError(
        `${outcome} needs exit code -1, not ${exitCode.value}`,
      );
    }
    if (
      OUTCOMES_BEFORE_THE_AGENT_REPORTS.includes(outcome) &&
      reportsWork(reported)
    ) {
      throw new InvalidRunOutcomeError(
        `${outcome} cannot carry a handover, a session or heads`,
      );
    }
    if (message !== null && !OUTCOMES_WITH_A_MESSAGE.includes(outcome)) {
      throw new InvalidRunOutcomeError(`${outcome} cannot carry a message`);
    }

    return new RunCompletion(
      outcome,
      exitCode,
      message,
      reported.usageLimited === true,
      reported.credentialRejected === true,
      reported.refusedByEgress === true,
      reported.unfetched === true,
    );
  }

  get timedOut(): boolean {
    return this.outcome === 'timed-out';
  }

  // Its harness's message reads as if the run got no secrets: its credential was rejected, or egress turned its sandbox away.
  get mayLackItsSecrets(): boolean {
    return (
      this.outcome === 'failed' &&
      (this.credentialRejected || this.refusedByEgress)
    );
  }

  // The runner may not use the secrets of the run any more, so egress refused the credential and its provider did not.
  turnOutcome(secretsNotAllowed = false): RunOutcome {
    switch (this.outcome) {
      case 'ended':
        return RunOutcome.of({ exitCode: this.exitCode, failed: false });
      case 'failed':
        return RunOutcome.of({
          exitCode: this.exitCode,
          failed: true,
          usageLimited: this.usageLimited,
          credentialRejected: this.credentialRejected,
          secretsNotAllowed: this.mayLackItsSecrets && secretsNotAllowed,
          detail: this.message,
        });
      case 'setup-failed':
        return RunOutcome.of({
          exitCode: this.exitCode,
          failed: true,
          setupFailed: true,
          unfetched: this.unfetched,
          detail: this.message,
        });
      case 'stopped':
        return RunOutcome.stopped(this.exitCode);
      case 'timed-out':
        throw new InvalidRunOutcomeError(
          'timed-out ends no turn: the host lost the run',
        );
    }
  }
}
