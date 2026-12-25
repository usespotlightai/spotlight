import { InviteNotPendingError } from '@identity/domain/exceptions/invite-not-pending.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const INVITE_STATUSES = [
  'pending',
  'accepted',
  'revoked',
  'expired',
  'stopped',
] as const;

export type InviteStatus = (typeof INVITE_STATUSES)[number];

export const WAITING_INVITE_STATUSES = [
  'pending',
  'stopped',
] as const satisfies readonly InviteStatus[];

export type WaitingInviteStatus = (typeof WAITING_INVITE_STATUSES)[number];

export const isWaiting = (
  status: InviteStatus,
): status is WaitingInviteStatus =>
  WAITING_INVITE_STATUSES.some((each) => each === status);

type NotPendingStatus = Exclude<InviteStatus, WaitingInviteStatus>;

const INVITE_STAGES = ['pending', 'accepted', 'revoked'] as const;

export type InviteStageKind = (typeof INVITE_STAGES)[number];

const NOT_PENDING_BECAUSE: Record<NotPendingStatus, string> = {
  accepted: 'has already been accepted',
  revoked: 'has been revoked',
  expired: 'has expired. Please request a new one',
};

export const inviteNotPending = (
  status: NotPendingStatus,
): InviteNotPendingError =>
  new InviteNotPendingError(NOT_PENDING_BECAUSE[status]);

export const WORKSPACE_INVITE_LIFECYCLE = lifecycle(
  {
    name: 'workspace invite',
    states: INVITE_STAGES,
    initial: ['pending'],
    transitions: {
      resend: { from: ['pending'], to: 'pending' },
      accept: { from: ['pending'], to: 'accepted' },
      revoke: { from: ['pending'], to: 'revoked' },
    },
  },
  ({ from }) =>
    from === 'pending'
      ? new InviteNotPendingError('is still pending')
      : inviteNotPending(from),
);
