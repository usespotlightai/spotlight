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

export const runAgainAfter = (end: RunEnd): Retry =>
  end.failure === 'usage-limited' ? PAST_THE_LIMIT : Retry.never();
