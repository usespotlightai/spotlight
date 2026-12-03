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
      finish: { from: ['queued', 'running'], to: 'finished' },
      reachCeiling: { from: ['queued', 'running'], to: 'ceiling-reached' },
      stop: { from: ['queued', 'running'], to: 'stopped' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('replay', `cannot ${event} while ${from}`),
);

export const DISPATCHING_REPLAY_STATES: readonly ReplayState[] =
  REPLAY_STATES.filter((state) => !REPLAY_LIFECYCLE.isTerminal(state));
