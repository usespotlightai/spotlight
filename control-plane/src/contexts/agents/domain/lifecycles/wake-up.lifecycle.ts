import { WakeUpNotAdmittedError } from '@agents/domain/exceptions/wake-up-not-admitted.error';
import { WAKE_UP_STATES } from '@agents/domain/value-objects/wake-up-state';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const WAKE_UP_LIFECYCLE = lifecycle(
  {
    name: 'wake-up',
    states: WAKE_UP_STATES,
    initial: ['waiting'],
    transitions: {
      admit: { from: ['waiting'], to: 'admitted' },
      refuse: { from: ['waiting'], to: 'refused' },
      // A newer run takes the place of one that never began.
      start: { from: ['admitted', 'started'], to: 'started' },
      end: { from: ['admitted', 'started'], to: 'ended' },
      lapse: { from: ['admitted', 'started'], to: 'lapsed' },
      cancel: { from: ['waiting', 'admitted', 'started'], to: 'cancelled' },
    },
  },
  ({ event, from }) =>
    event === 'start'
      ? new WakeUpNotAdmittedError(from)
      : new InconsistentStateError('wake-up', `cannot ${event} while ${from}`),
);
