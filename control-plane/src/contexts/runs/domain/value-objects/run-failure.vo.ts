import { InvalidRunOutcomeError } from '@runs/domain/exceptions/invalid-run-outcome.error';
import { Retry } from '@shared-kernel/domain/value-objects/retry.vo';
import {
  isRunFailureCode,
  type RunFailureCode,
} from '@shared-kernel/domain/value-objects/run-failure-code';

export const RUN_FAILURES = {
  exited: Retry.never(),
  // A run that waits out usage limits runs six times at most; the limit's hold, not this backoff, sets each wait (R11-P3-4).
  'usage-limited': Retry.backoff({
    maxAttempts: 6,
    initialDelayMs: 0,
    maxDelayMs: 0,
  }),
  // A run whose harness's provider rejected the runner's credential never reached its agent; it waits on the queue like one at a usage limit, while the credential's hold sets each wait (R11-P3-14).
  'credential-rejected': Retry.backoff({
    maxAttempts: 6,
    initialDelayMs: 0,
    maxDelayMs: 0,
  }),
  // The operator took away the permission to use secrets, or the platform provisioner, while the run was going on. It waits on the queue for a runner that may use them, with no hold, as often as one whose credential was rejected.
  'secrets-not-allowed': Retry.backoff({
    maxAttempts: 6,
    initialDelayMs: 0,
    maxDelayMs: 0,
  }),
  unprepared: Retry.never(),
  // A fetch or clone failed for a reason that passes, such as a 403, 429, 5xx, a network error or a clone the host's mirror left incomplete; tried four times over about three and a half minutes (R11-P3-1, R11-P3-63).
  unfetched: Retry.backoff({
    maxAttempts: 4,
    initialDelayMs: 30_000,
    maxDelayMs: 120_000,
  }),
  refused: Retry.never(),
  unprovisioned: Retry.never(),
  'start-gate-unanswered': Retry.backoff({
    maxAttempts: 6,
    initialDelayMs: 5_000,
    maxDelayMs: 120_000,
  }),
  'runner-lost': Retry.backoff({
    maxAttempts: 3,
    initialDelayMs: 0,
    maxDelayMs: 0,
  }),
  'timed-out': Retry.backoff({
    maxAttempts: 3,
    initialDelayMs: 0,
    maxDelayMs: 0,
  }),
  cancelled: Retry.never(),
} as const satisfies Record<RunEndFailureCode, Retry>;

type RunEndFailureCode = Exclude<RunFailureCode, 'superseded'>;

/** Why a run failed: in its own work, or for a reason outside it that no change to its prompt can fix. */
export type RunFailureCause =
  | 'work'
  | 'refused'
  | 'setup'
  | 'infrastructure'
  | 'cancelled';

const RUN_FAILURE_CAUSES = {
  exited: 'work',
  'usage-limited': 'infrastructure',
  'credential-rejected': 'infrastructure',
  'secrets-not-allowed': 'infrastructure',
  'timed-out': 'work',
  refused: 'refused',
  unprepared: 'setup',
  unfetched: 'infrastructure',
  unprovisioned: 'infrastructure',
  'start-gate-unanswered': 'infrastructure',
  'runner-lost': 'infrastructure',
  cancelled: 'cancelled',
} as const satisfies Record<RunEndFailureCode, RunFailureCause>;

const isRunEndFailureCode = (code: string): code is RunEndFailureCode =>
  isRunFailureCode(code) && code in RUN_FAILURES;

export class RunFailure {
  private constructor(readonly code: RunEndFailureCode) {}

  static of(code: string): RunFailure {
    if (!isRunEndFailureCode(code)) {
      throw new InvalidRunOutcomeError(`failure code ${code} is unknown`);
    }

    return new RunFailure(code);
  }

  get retry(): Retry {
    return RUN_FAILURES[this.code];
  }

  /** Why a run that ended so failed; none for a run that did not fail, or failed in a way only its requester knows, such as a superseded task run. Cancelled means a person or Spotlight cancelled it on the queue, before its agent ran again; refused means Spotlight refused to start it. */
  static causeOfEnding(ending: {
    readonly cancelled: boolean;
    readonly failure: string | null;
  }): RunFailureCause | null {
    const failure =
      ending.failure !== null && isRunEndFailureCode(ending.failure)
        ? RunFailure.of(ending.failure)
        : null;

    // A cancelled run that names a failure in its own work, such as a time-out it waited to retry, stopped in that work first.
    if (ending.cancelled) {
      return failure?.cause === 'work' ? 'work' : 'cancelled';
    }

    return failure?.cause ?? null;
  }

  get cause(): RunFailureCause {
    return RUN_FAILURE_CAUSES[this.code];
  }

  get countsAttempts(): boolean {
    return this.retry.allowsRetry || this.code === 'unprovisioned';
  }

  get cancelled(): boolean {
    return this.code === 'cancelled';
  }

  equals(other: RunFailure): boolean {
    return this.code === other.code;
  }
}
