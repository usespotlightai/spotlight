import { InviteNotPendingError } from '@identity/domain/exceptions/invite-not-pending.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const INVITE_STATUSES = [
  'pending',
  'accepted',
  'revoked',
  'expired',
] as const;

export type InviteStatus = (typeof INVITE_STATUSES)[number];

const NOT_PENDING_BECAUSE: Record<Exclude<InviteStatus, 'pending'>, string> = {
  accepted: 'has already been accepted',
  revoked: 'has been revoked',
  expired: 'has expired. Please request a new one',
};

export const WORKSPACE_INVITE_LIFECYCLE = lifecycle(
  {
    name: 'workspace invite',
    states: INVITE_STATUSES,
    initial: ['pending'],
    transitions: {
      expire: { from: ['pending'], to: 'expired' },
      resend: { from: ['pending', 'expired'], to: 'pending' },
      accept: { from: ['pending'], to: 'accepted' },
      revoke: { from: ['pending', 'expired', 'revoked'], to: 'revoked' },
    },
  },
  ({ from }) =>
    new InviteNotPendingError(
      from === 'pending' ? 'is still pending' : NOT_PENDING_BECAUSE[from],
    ),
);
