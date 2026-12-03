import { lifecycle } from '@shared-kernel/domain/lifecycle';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';

export const PROPOSAL_STATES = [
  'open',
  'accepted',
  'created',
  'dismissed',
  'replaced',
] as const;

export type ProposalState = (typeof PROPOSAL_STATES)[number];

type ProposalEvent =
  | 'accept'
  | 'create'
  | 'reopen'
  | 'dismiss'
  | 'replace'
  | 'restore';

const BECOMING: Record<ProposalEvent, string> = {
  accept: 'accepted',
  create: 'created',
  reopen: 'reopened',
  dismiss: 'dismissed',
  replace: 'replaced',
  restore: 'restored',
};

export const TASK_PROPOSAL_LIFECYCLE = lifecycle(
  {
    name: 'task proposal',
    states: PROPOSAL_STATES,
    initial: ['open'],
    transitions: {
      accept: { from: ['open'], to: 'accepted' },
      create: { from: ['accepted'], to: 'created' },
      reopen: { from: ['accepted'], to: 'open' },
      dismiss: { from: ['open'], to: 'dismissed' },
      replace: { from: ['open'], to: 'replaced' },
      restore: { from: ['dismissed', 'replaced'], to: 'open' },
    },
  },
  ({ event, from }) =>
    new InvalidTaskProposalError(
      `Proposal is ${from}. It cannot be ${BECOMING[event]}.`,
    ),
);
