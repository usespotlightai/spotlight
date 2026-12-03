import { JUDGING_STATUSES } from '@replays/domain/value-objects/judging-status';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const CHANGE_JUDGING_LIFECYCLE = lifecycle(
  {
    name: 'change judging',
    states: JUDGING_STATUSES,
    initial: ['pending'],
    transitions: {
      judge: { from: ['pending'], to: 'judged' },
      fail: { from: ['pending'], to: 'failed' },
      requeue: { from: ['judged'], to: 'pending' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'change judging',
      `cannot ${event} while ${from}`,
    ),
);
