import { ROUTINE_STATES } from '@agents/domain/value-objects/routine-state';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const ROUTINE_LIFECYCLE = lifecycle(
  {
    name: 'routine',
    states: ROUTINE_STATES,
    initial: ['active'],
    transitions: {
      // The one turn of a follow-up.
      finish: { from: ['active'], to: 'finished' },
      retry: { from: ['finished'], to: 'active' },
      pause: { from: ['active'], to: 'paused' },
      resume: { from: ['paused'], to: 'active' },
      redefine: { from: ['active', 'paused', 'finished'], to: 'active' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('routine', `cannot ${event} while ${from}`),
);
