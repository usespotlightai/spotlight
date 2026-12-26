import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const MEMORY_RETIREMENT_STATES = [
  'proposed',
  'opened',
  'merged',
  'closed',
] as const;

export type MemoryRetirementState = (typeof MEMORY_RETIREMENT_STATES)[number];

export const MEMORY_RETIREMENT_LIFECYCLE = lifecycle(
  {
    name: 'memory retirement',
    states: MEMORY_RETIREMENT_STATES,
    initial: ['proposed'],
    transitions: {
      open: { from: ['proposed'], to: 'opened' },
      merge: { from: ['opened'], to: 'merged' },
      close: { from: ['proposed', 'opened'], to: 'closed' },
      leave: { from: ['opened'], to: 'closed' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'memory retirement',
      `cannot ${event} while ${from}`,
    ),
);
