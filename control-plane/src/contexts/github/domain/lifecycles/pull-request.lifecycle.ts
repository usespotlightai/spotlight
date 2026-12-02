import { PULL_REQUEST_STATES } from '@github/domain/value-objects/pull-request-state.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const PULL_REQUEST_LIFECYCLE = lifecycle(
  {
    name: 'pull request',
    states: PULL_REQUEST_STATES,
    initial: ['open', 'merged', 'closed'],
    transitions: {
      close: { from: ['open'], to: 'closed' },
      merge: { from: ['open', 'closed'], to: 'merged' },
      reopen: { from: ['closed'], to: 'open' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('pull request', `cannot ${event} while ${from}`),
);

export type PullRequestEvent = keyof typeof PULL_REQUEST_LIFECYCLE.transitions;
