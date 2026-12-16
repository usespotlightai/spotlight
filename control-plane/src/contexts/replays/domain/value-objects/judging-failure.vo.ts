import { InvalidJudgingFailureError } from '@replays/domain/exceptions/invalid-judging-failure.error';
import { Retry } from '@shared-kernel/domain/value-objects/retry.vo';

const AGAIN = Retry.backoff({
  maxAttempts: 4,
  initialDelayMs: 30_000,
  maxDelayMs: 600_000,
});

const ONCE_MORE = Retry.backoff({
  maxAttempts: 3,
  initialDelayMs: 30_000,
  maxDelayMs: 300_000,
});

export const JUDGING_FAILURE_CODES = [
  'no-evidence',
  'no-reference',
  'unlike-pair',
  'request-failed',
  'insufficient-credits',
  'unreadable',
  'ungrounded',
  'errored',
  'interrupted',
  'unavailable',
  // Its replay, or that replay's search, reached its ceiling before a judge session started (R11-P1-78).
  'stopped-before-judging',
  // The team's judge changed after the judging was asked for, so no verdict of another judge mixes into its reading.
  'judge-changed',
] as const;

export type JudgingFailureCode = (typeof JUDGING_FAILURE_CODES)[number];

const JUDGING_FAILURES: Readonly<Record<JudgingFailureCode, Retry>> = {
  'no-evidence': Retry.never(),
  'no-reference': Retry.never(),
  'unlike-pair': Retry.never(),
  'request-failed': AGAIN,
  'insufficient-credits': Retry.never(),
  unreadable: ONCE_MORE,
  ungrounded: ONCE_MORE,
  errored: AGAIN,
  interrupted: Retry.never(),
  unavailable: Retry.never(),
  'stopped-before-judging': Retry.never(),
  'judge-changed': Retry.never(),
};

const isCode = (code: string): code is JudgingFailureCode =>
  JUDGING_FAILURE_CODES.some((each) => each === code);

export class JudgingFailure {
  private constructor(
    readonly code: JudgingFailureCode,
    readonly at: Date,
  ) {}

  static of(code: string, at: Date): JudgingFailure {
    if (!isCode(code)) {
      throw new InvalidJudgingFailureError(code);
    }

    return new JudgingFailure(code, at);
  }

  get retry(): Retry {
    return JUDGING_FAILURES[this.code];
  }
}
