import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const MEMORY_PROPOSAL_STATES = [
  'proposed',
  'opened',
  'merged',
  'closed',
] as const;

export type MemoryProposalState = (typeof MEMORY_PROPOSAL_STATES)[number];

export const MEMORY_PROPOSAL_LIFECYCLE = lifecycle(
  {
    name: 'memory proposal',
    states: MEMORY_PROPOSAL_STATES,
    initial: ['proposed'],
    transitions: {
      open: { from: ['proposed', 'opened'], to: 'opened' },
      withdraw: { from: ['opened'], to: 'proposed' },
      merge: { from: ['opened'], to: 'merged' },
      close: { from: ['proposed', 'opened'], to: 'closed' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'memory proposal',
      `cannot ${event} while ${from}`,
    ),
);
