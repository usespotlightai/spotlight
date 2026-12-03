import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const DUPLICATE_CHECK_STATES = [
  'pending',
  'compared',
  'failed',
] as const;

export type DuplicateCheckState = (typeof DUPLICATE_CHECK_STATES)[number];

export const DUPLICATE_CHECK_LIFECYCLE = lifecycle(
  {
    name: 'duplicate check',
    states: DUPLICATE_CHECK_STATES,
    initial: ['pending'],
    transitions: {
      ask: { from: ['pending'], to: 'pending' },
      compare: { from: ['pending'], to: 'compared' },
      fail: { from: ['pending'], to: 'failed' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'duplicate check',
      `cannot ${event} while ${from}`,
    ),
);
