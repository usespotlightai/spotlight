import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

const NOTICE_STATUSES = ['open', 'resolved'] as const;

export type NoticeStatus = (typeof NOTICE_STATUSES)[number];

export const NOTICE_LIFECYCLE = lifecycle(
  {
    name: 'notice',
    states: NOTICE_STATUSES,
    initial: ['open'],
    transitions: {
      resolve: { from: ['open'], to: 'resolved' },
      reopen: { from: ['resolved'], to: 'open' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('notice', `cannot ${event} while ${from}`),
);
