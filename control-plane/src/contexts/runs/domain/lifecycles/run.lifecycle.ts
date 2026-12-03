import { InvalidRunTransitionError } from '@runs/domain/exceptions/invalid-run-transition.error';
import type { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RUN_STATES } from '@runs/domain/value-objects/run-state';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const RUN_LIFECYCLE = lifecycle(
  {
    name: 'run',
    states: RUN_STATES,
    initial: ['queued'],
    transitions: {
      claim: { from: ['queued'], to: 'claimed' },
      requeue: { from: ['claimed'], to: 'queued' },
      suspend: { from: ['claimed'], to: 'suspended' },
      resume: { from: ['suspended'], to: 'queued' },
      complete: { from: ['queued', 'claimed', 'suspended'], to: 'completed' },
      fail: { from: ['queued', 'claimed', 'suspended'], to: 'failed' },
      cancel: { from: ['queued', 'claimed', 'suspended'], to: 'cancelled' },
    },
  },
  ({ event, from }) =>
    new InvalidRunTransitionError(`A ${from} run cannot ${event}.`),
);

export type RunEndEvent = 'complete' | 'fail' | 'cancel';

export const endEventOf = (outcome: RunOutcome): RunEndEvent =>
  outcome.cancelled ? 'cancel' : outcome.failed ? 'fail' : 'complete';
