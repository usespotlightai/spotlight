import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

const INBOX_REQUEST_STATUSES = ['open', 'resolved'] as const;

export type InboxRequestStatus = (typeof INBOX_REQUEST_STATUSES)[number];

export const INBOX_REQUEST_LIFECYCLE = lifecycle(
  {
    name: 'inbox request',
    states: INBOX_REQUEST_STATUSES,
    initial: ['open'],
    transitions: {
      resolve: { from: ['open'], to: 'resolved' },
      reopen: { from: ['resolved'], to: 'open' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError(
      'inbox request',
      `cannot ${event} while ${from}`,
    ),
);
