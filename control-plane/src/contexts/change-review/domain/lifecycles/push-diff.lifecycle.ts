import { PushDiffStateConflictError } from '@change-review/domain/exceptions/push-diff-state-conflict.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const PUSH_DIFF_STATUSES = [
  'waiting',
  'diffed',
  'failed',
  'superseded',
] as const;

export type PushDiffStatus = (typeof PUSH_DIFF_STATUSES)[number];

export const PUSH_DIFF_LIFECYCLE = lifecycle(
  {
    name: 'push diff',
    states: PUSH_DIFF_STATUSES,
    initial: ['waiting'],
    transitions: {
      diff: { from: ['waiting'], to: 'diffed' },
      supersede: { from: ['waiting'], to: 'superseded' },
      fail: { from: ['waiting'], to: 'failed' },
      expire: { from: ['waiting'], to: 'failed' },
    },
  },
  ({ event, from }) =>
    new PushDiffStateConflictError(`cannot ${event} while ${from}`),
);

export type PushDiffEvent = keyof typeof PUSH_DIFF_LIFECYCLE.transitions;
