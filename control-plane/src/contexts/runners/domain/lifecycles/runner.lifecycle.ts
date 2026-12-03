import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

const RUNNER_STATUSES = ['waiting', 'working', 'ended'] as const;

export type RunnerStatus = (typeof RUNNER_STATUSES)[number];

export const RUNNER_LIFECYCLE = lifecycle(
  {
    name: 'runner',
    states: RUNNER_STATUSES,
    initial: ['waiting'],
    transitions: {
      claim: { from: ['waiting'], to: 'working' },
      end: { from: ['waiting', 'working', 'ended'], to: 'ended' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('runner', `cannot ${event} while ${from}`),
);
