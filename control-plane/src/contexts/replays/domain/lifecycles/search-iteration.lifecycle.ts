import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const SEARCH_ITERATION_STATES = [
  'wanted',
  'running',
  'ended',
  'failed',
] as const;

export type SearchIterationState = (typeof SEARCH_ITERATION_STATES)[number];

export const SEARCH_ITERATION_LIFECYCLE = lifecycle(
  {
    name: 'search iteration',
    states: SEARCH_ITERATION_STATES,
    initial: ['wanted'],
    transitions: {
      queue: { from: ['wanted'], to: 'running' },
      end: { from: ['wanted', 'running'], to: 'ended' },
      fail: { from: ['wanted', 'running'], to: 'failed' },
      take: { from: ['wanted'], to: 'ended' },
      findNoFailures: { from: ['wanted'], to: 'ended' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'search iteration',
      `cannot ${event} while ${from}`,
    ),
);
