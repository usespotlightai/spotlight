import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

const RUN_GRANTS_STATUSES = ['active', 'lease-lost', 'ended'] as const;

export type RunGrantsStatus = (typeof RUN_GRANTS_STATUSES)[number];

export const RUN_GRANTS_LIFECYCLE = lifecycle(
  {
    name: 'run grants',
    states: RUN_GRANTS_STATUSES,
    initial: ['active'],
    transitions: {
      holdLease: { from: ['active', 'lease-lost'], to: 'active' },
      loseLease: { from: ['active', 'lease-lost'], to: 'lease-lost' },
      end: { from: ['active', 'lease-lost', 'ended'], to: 'ended' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('run grants', `cannot ${event} while ${from}`),
);
