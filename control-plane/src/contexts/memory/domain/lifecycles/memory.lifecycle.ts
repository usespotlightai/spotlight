import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

const MEMORY_LIFECYCLE_STATUSES = ['active', 'retired', 'superseded'] as const;

export type MemoryLifecycleStatus = (typeof MEMORY_LIFECYCLE_STATUSES)[number];

export const MEMORY_LIFECYCLE = lifecycle(
  {
    name: 'memory',
    states: MEMORY_LIFECYCLE_STATUSES,
    initial: ['active'],
    transitions: {
      correct: { from: ['active'], to: 'active' },
      retire: { from: ['active'], to: 'retired' },
      supersede: { from: ['active'], to: 'superseded' },
      restore: { from: ['retired'], to: 'active' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('memory', `cannot ${event} while ${from}`),
);
