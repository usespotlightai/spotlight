import type { PushDiffRecorded } from '@change-review/domain/events/push-diff-recorded.event';
import type { PushDiffRequeued } from '@change-review/domain/events/push-diff-requeued.event';
import type { PushDiffReservationDropped } from '@change-review/domain/events/push-diff-reservation-dropped.event';
import type { PushDiffUnclaimed } from '@change-review/domain/events/push-diff-unclaimed.event';
import type { StackCheckQueued } from '@change-review/domain/events/stack-check-queued.event';
import type { StackCheckRedrafted } from '@change-review/domain/events/stack-check-redrafted.event';
import type { StackCheckReservationDropped } from '@change-review/domain/events/stack-check-reservation-dropped.event';
import type { StackCheckUnclaimed } from '@change-review/domain/events/stack-check-unclaimed.event';
import {
  signalling,
  type WorkSignalMapper,
} from '@platform/signals/work-signal-mappers';
import { workIn } from '@shared-kernel/application/ports/work-signals.port';

type ReviewWorkWaits =
  | PushDiffRecorded
  | PushDiffRequeued
  | PushDiffUnclaimed
  | PushDiffReservationDropped
  | StackCheckQueued
  | StackCheckUnclaimed
  | StackCheckRedrafted
  | StackCheckReservationDropped;

export const CHANGE_REVIEW_WORK_SIGNALS: readonly WorkSignalMapper[] = [
  signalling<ReviewWorkWaits>(
    'change-review.review-work-waits',
    [
      'push-diff.recorded',
      'push-diff.requeued',
      'push-diff.unclaimed',
      'push-diff.reservation-dropped',
      'stack-check.queued',
      'stack-check.unclaimed',
      'stack-check.redrafted',
      'stack-check.reservation-dropped',
    ],
    (event) => workIn(event.workspaceId.value),
  ),
];
