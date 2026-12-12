import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const MEMORY_PULL_REQUEST_STATES = [
  'open',
  'closing',
  'merged',
  'closed',
] as const;

export type MemoryPullRequestState =
  (typeof MEMORY_PULL_REQUEST_STATES)[number];

/**
 * A memory pull request is open while it holds proposals. Spotlight marks it closing once none is left for its
 * repository, before it asks the code host to close it, so the close is recorded before it happens. One a person
 * pushed to before the close stays open.
 */
export const MEMORY_PULL_REQUEST_LIFECYCLE = lifecycle(
  {
    name: 'memory pull request',
    states: MEMORY_PULL_REQUEST_STATES,
    initial: ['open'],
    transitions: {
      empty: { from: ['open'], to: 'closing' },
      keep: { from: ['closing'], to: 'open' },
      merge: { from: ['open', 'closing'], to: 'merged' },
      close: { from: ['open', 'closing'], to: 'closed' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'memory pull request',
      `cannot ${event} while ${from}`,
    ),
);
