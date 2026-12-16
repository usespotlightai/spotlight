import {
  REPLAY_STATES,
  type ReplayState,
} from '@replays/domain/value-objects/replay-state';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const REPLAY_LIFECYCLE = lifecycle(
  {
    name: 'replay',
    states: REPLAY_STATES,
    initial: ['queued'],
    transitions: {
      reserve: { from: ['queued', 'running'], to: 'running' },
      finish: { from: ['queued', 'running', 'paused'], to: 'finished' },
      reachCeiling: { from: ['queued', 'running'], to: 'ceiling-reached' },
      pause: { from: ['queued', 'running'], to: 'paused' },
      // A calibration that ended at its ceiling before pausing existed resumes as a paused one does.
      resume: { from: ['paused', 'ceiling-reached'], to: 'queued' },
      stop: { from: ['queued', 'running', 'paused'], to: 'stopped' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('replay', `cannot ${event} while ${from}`),
);

// The states that reserve runs; a paused replay holds none.
export const DISPATCHING_REPLAY_STATES: readonly ReplayState[] =
  REPLAY_STATES.filter((state) => REPLAY_LIFECYCLE.can('reserve', state));
