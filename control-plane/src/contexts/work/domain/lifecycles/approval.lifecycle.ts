import { lifecycle } from '@shared-kernel/domain/lifecycle';
import { InvalidApprovalAnswerError } from '@work/domain/exceptions/invalid-approval-answer.error';

export const APPROVAL_STATUSES = ['pending', 'approved', 'dismissed'] as const;

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_LIFECYCLE = lifecycle(
  {
    name: 'approval',
    states: APPROVAL_STATUSES,
    initial: ['pending'],
    transitions: {
      approve: { from: ['pending'], to: 'approved' },
      dismiss: { from: ['pending'], to: 'dismissed' },
    },
  },
  ({ from }) =>
    new InvalidApprovalAnswerError(`Approval request was already ${from}.`),
);
