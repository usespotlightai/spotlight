import { UPKEEP_PROPOSAL_STATES } from '@memory/domain/value-objects/upkeep-change';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const UPKEEP_PROPOSAL_LIFECYCLE = lifecycle(
  {
    name: 'memory upkeep proposal',
    states: UPKEEP_PROPOSAL_STATES,
    initial: ['pending'],
    transitions: {
      approve: { from: ['pending'], to: 'approved' },
      reject: { from: ['pending'], to: 'rejected' },
      apply: { from: ['approved'], to: 'applied' },
      lapse: { from: ['approved'], to: 'lapsed' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'memory upkeep proposal',
      `cannot ${event} while ${from}`,
    ),
);
