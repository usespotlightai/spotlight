import type { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';

export const JUDGING_STATUSES = ['pending', 'judged', 'failed'] as const;

type JudgingStatus = (typeof JUDGING_STATUSES)[number];

export type JudgingProgress = StateOf<
  JudgingStatus,
  {
    pending: { readonly job: PendingJob };
    judged: { readonly judgedAt: Date };
    failed: { readonly failure: JudgingFailure };
  }
>;
