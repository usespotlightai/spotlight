import { lifecycle } from '@shared-kernel/domain/lifecycle';
import { InvalidHoldTransitionError } from '@work/domain/exceptions/invalid-hold-transition.error';

const HOLD_STATUSES = ['open', 'ended'] as const;

export type HoldStatus = (typeof HOLD_STATUSES)[number];

export const HOLD_LIFECYCLE = lifecycle(
  {
    name: 'hold',
    states: HOLD_STATUSES,
    initial: ['open'],
    transitions: {
      end: { from: ['open'], to: 'ended' },
    },
  },
  () => new InvalidHoldTransitionError('that has ended cannot end'),
);
