import type { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export const REVIEW_WORK_RUNNERS = Symbol('REVIEW_WORK_RUNNERS');

export interface ReviewWorkRunnersPort {
  // By: the runner whose lease ended. A runner that claimed the same work after it works on. Without it, every runner of the work ends.
  // At: when the check ended, where its event says. Without it, the runner ends now.
  checkReleased(
    stackId: ChangeStackId,
    by: RunnerId | null,
    at?: Date,
  ): Promise<void>;

  diffReleased(diffId: PushDiffId, by: RunnerId | null): Promise<void>;

  reservationDropped(runner: RunnerId): Promise<void>;
}
