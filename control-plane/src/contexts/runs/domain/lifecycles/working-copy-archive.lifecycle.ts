import { InvalidWorkingCopyArchiveTransitionError } from '@runs/domain/exceptions/invalid-working-copy-archive-transition.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

const WORKING_COPY_ARCHIVE_STATUSES = [
  'granted',
  'completed',
  'removed',
] as const;

export type WorkingCopyArchiveStatus =
  (typeof WORKING_COPY_ARCHIVE_STATUSES)[number];

export const WORKING_COPY_ARCHIVE_LIFECYCLE = lifecycle(
  {
    name: 'working copy archive',
    states: WORKING_COPY_ARCHIVE_STATUSES,
    initial: ['granted'],
    transitions: {
      complete: { from: ['granted', 'completed'], to: 'completed' },
      completeAfterRemoval: { from: ['removed'], to: 'removed' },
      remove: { from: ['granted', 'completed', 'removed'], to: 'removed' },
    },
  },
  ({ event, from }) =>
    new InvalidWorkingCopyArchiveTransitionError(
      `that is ${from} cannot ${event}`,
    ),
);
