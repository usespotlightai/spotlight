import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const MEMORY_PROPOSAL_STATES = [
  'proposed',
  'approved',
  'rejected',
  'lapsed',
] as const;

export type MemoryProposalState = (typeof MEMORY_PROPOSAL_STATES)[number];

export const MEMORY_PROPOSAL_LIFECYCLE = lifecycle(
  {
    name: 'memory proposal',
    states: MEMORY_PROPOSAL_STATES,
    initial: ['proposed'],
    transitions: {
      approve: { from: ['proposed'], to: 'approved' },
      reject: { from: ['proposed'], to: 'rejected' },
      lapse: { from: ['approved'], to: 'lapsed' },
      restore: { from: ['rejected'], to: 'proposed' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'memory proposal',
      `cannot ${event} while ${from}`,
    ),
);
