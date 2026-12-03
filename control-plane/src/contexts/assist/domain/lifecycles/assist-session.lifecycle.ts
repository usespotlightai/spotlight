import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const ASSIST_SESSION_STATUSES = [
  'ordered',
  'running',
  'submitted',
  'failed',
] as const;

export type AssistProgressStatus = (typeof ASSIST_SESSION_STATUSES)[number];

export const ASSIST_SESSION_LIFECYCLE = lifecycle(
  {
    name: 'assist session',
    states: ASSIST_SESSION_STATUSES,
    initial: ['ordered'],
    transitions: {
      queue: { from: ['ordered'], to: 'running' },
      submit: { from: ['running'], to: 'submitted' },
      fail: { from: ['ordered', 'running'], to: 'failed' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'assist session',
      `cannot ${event} while ${from}`,
    ),
);
