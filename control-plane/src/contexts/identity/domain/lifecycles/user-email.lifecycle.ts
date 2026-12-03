import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const USER_EMAIL_STATUSES = ['verified', 'pending', 'expired'] as const;

export type UserEmailStatus = (typeof USER_EMAIL_STATUSES)[number];

export const USER_EMAIL_LIFECYCLE = lifecycle(
  {
    name: 'user email',
    states: USER_EMAIL_STATUSES,
    initial: ['pending'],
    transitions: {
      expire: { from: ['pending'], to: 'expired' },
      resend: { from: ['pending', 'expired'], to: 'pending' },
      verify: { from: ['pending', 'verified'], to: 'verified' },
    },
  },
  ({ event, from }) =>
    new InconsistentStateError('user email', `cannot ${event} while ${from}`),
);
