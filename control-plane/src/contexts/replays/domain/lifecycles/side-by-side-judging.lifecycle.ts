import { JUDGING_STATUSES } from '@replays/domain/value-objects/judging-status';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const SIDE_BY_SIDE_JUDGING_LIFECYCLE = lifecycle(
  {
    name: 'side-by-side judging',
    states: JUDGING_STATUSES,
    initial: ['pending'],
    transitions: {
      judge: { from: ['pending'], to: 'judged' },
      fail: { from: ['pending'], to: 'failed' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'side-by-side judging',
      `cannot ${event} while ${from}`,
    ),
);
