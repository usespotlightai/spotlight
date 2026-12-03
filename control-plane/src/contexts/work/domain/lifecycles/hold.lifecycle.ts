import { lifecycle } from '@shared-kernel/domain/lifecycle';
import { InvalidHoldTransitionError } from '@work/domain/exceptions/invalid-hold-transition.error';

const HOLD_STATUSES = ['open', 'ended'] as const;

export type HoldStatus = (typeof HOLD_STATUSES)[number];

type HoldEvent = 'takeTurn' | 'holdMove' | 'end';

const DOING: Record<HoldEvent, string> = {
  takeTurn: 'take a turn',
  holdMove: 'hold a move',
  end: 'end',
};

export const HOLD_LIFECYCLE = lifecycle(
  {
    name: 'hold',
    states: HOLD_STATUSES,
    initial: ['open'],
    transitions: {
      takeTurn: { from: ['open'], to: 'open' },
      holdMove: { from: ['open'], to: 'open' },
      end: { from: ['open'], to: 'ended' },
    },
  },
  ({ event }) =>
    new InvalidHoldTransitionError(`that has ended cannot ${DOING[event]}`),
);
