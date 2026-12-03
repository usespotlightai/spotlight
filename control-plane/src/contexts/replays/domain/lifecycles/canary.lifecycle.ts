import { CANARY_STATES } from '@replays/domain/value-objects/canary-state';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const CANARY_LIFECYCLE = lifecycle(
  {
    name: 'canary',
    states: CANARY_STATES,
    initial: ['running'],
    transitions: {
      pass: { from: ['running'], to: 'passed' },
      fail: { from: ['running'], to: 'failed' },
      showNoEffect: { from: ['running'], to: 'no-effect' },
      runOut: { from: ['running'], to: 'inconclusive' },
      stop: { from: ['running'], to: 'stopped' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('canary', `cannot ${event} while ${from}`),
);

export type CanaryEvent = keyof typeof CANARY_LIFECYCLE.transitions;
