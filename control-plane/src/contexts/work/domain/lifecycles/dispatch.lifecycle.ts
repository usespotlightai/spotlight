import { lifecycle } from '@shared-kernel/domain/lifecycle';
import { InvalidDispatchTransitionError } from '@work/domain/exceptions/invalid-dispatch-transition.error';

const DISPATCH_STATUSES = ['ordered', 'enqueued', 'refused'] as const;

export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

export const DISPATCH_LIFECYCLE = lifecycle(
  {
    name: 'dispatch',
    states: DISPATCH_STATUSES,
    initial: ['ordered', 'refused'],
    transitions: {
      enqueue: { from: ['ordered'], to: 'enqueued' },
      refuse: { from: ['ordered'], to: 'refused' },
    },
  },
  ({ event, from }) =>
    new InvalidDispatchTransitionError(`A ${from} dispatch cannot ${event}.`),
);
