import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const DECISION_STATUSES = ['proposed', 'merged'] as const;

export type DecisionStatusValue = (typeof DECISION_STATUSES)[number];

export const DECISION_SET_LIFECYCLE = lifecycle(
  {
    name: 'decision set',
    states: DECISION_STATUSES,
    initial: ['proposed'],
    transitions: {
      record: { from: ['proposed'], to: 'proposed' },
      merge: { from: ['proposed', 'merged'], to: 'merged' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('decision set', `cannot ${event} while ${from}`),
);
