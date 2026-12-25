import type { EntryReason } from '@replays/domain/value-objects/entry-reason';
import type { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { Retry } from '@shared-kernel/domain/value-objects/retry.vo';
import {
  isRunFailureCode,
  type RunFailureCode,
} from '@shared-kernel/domain/value-objects/run-failure-code';

type Blame = 'candidate' | 'infrastructure';

export const FAILURE_BLAME: Readonly<Record<RunFailureCode, Blame>> = {
  exited: 'candidate',
  'usage-limited': 'infrastructure',
  'credential-rejected': 'infrastructure',
  'secrets-not-allowed': 'infrastructure',
  refused: 'candidate',
  unprepared: 'infrastructure',
  unfetched: 'infrastructure',
  unprovisioned: 'infrastructure',
  'start-gate-unanswered': 'infrastructure',
  'runner-lost': 'infrastructure',
  'timed-out': 'candidate',
  cancelled: 'infrastructure',
  superseded: 'infrastructure',
};

export const blamesTheCandidate = (end: RunEnd): boolean => {
  if (end.failure !== null && isRunFailureCode(end.failure)) {
    return FAILURE_BLAME[end.failure] === 'candidate';
  }

  return end.result !== 'exhausted';
};

// A run that its runner's model usage limit stopped runs again once the limit may have reset, five times at most over about six hours (R10-36).
const PAST_THE_LIMIT = Retry.backoff({
  maxAttempts: 6,
  initialDelayMs: 15 * 60_000,
  maxDelayMs: 2 * 60 * 60_000,
});

// A run whose harness's provider rejected the runner's credential never reached its agent: it runs again on the same backoff, once its harness's hold lets it (R11-P3-14). So does one whose operator took away the permission to use secrets: the new run waits on the queue until the permission is back.
const RUNS_AGAIN: ReadonlySet<string> = new Set<RunFailureCode>([
  'usage-limited',
  'credential-rejected',
  'secrets-not-allowed',
]);

export const runAgainAfter = (end: RunEnd): Retry =>
  end.failure !== null && RUNS_AGAIN.has(end.failure)
    ? PAST_THE_LIMIT
    : Retry.never();

// Failures that stop a run before its agent takes a turn: the provider rejected the runner's credential, the operator took away the permission to use secrets, or the runner never got ready or never started.
const BEFORE_THE_AGENT: ReadonlySet<string> = new Set<RunFailureCode>([
  'credential-rejected',
  'secrets-not-allowed',
  'unprepared',
  'unfetched',
  'unprovisioned',
  'start-gate-unanswered',
]);

// An entry left unscored because its run failed before its agent took a turn, so a reading says it read nothing of it (R11-P3-14).
export const neverReachedTheAgent = (entry: {
  readonly succeeded: boolean | null;
  readonly reasons: readonly EntryReason[];
}): boolean =>
  entry.succeeded === null &&
  entry.reasons.some(
    (each) =>
      each.code === 'run-failed' &&
      each.detail !== null &&
      BEFORE_THE_AGENT.has(each.detail),
  );
