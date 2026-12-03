import type { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';

export const JUDGING_STATUSES = ['pending', 'judged', 'failed'] as const;

export type JudgingStatus = (typeof JUDGING_STATUSES)[number];

export const judgingStatusOf = (judging: {
  readonly judgedAt: Date | null;
  readonly failure: JudgingFailure | null;
}): JudgingStatus =>
  judging.judgedAt !== null
    ? 'judged'
    : judging.failure !== null
      ? 'failed'
      : 'pending';
