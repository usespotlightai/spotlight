import type { Proposal } from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';

export type ProposalWait = 'sending' | 'accepted';

export type ProposalOutcome = 'created' | 'failed' | null;

export type ProposalWaitEvent =
  | { readonly type: 'sent' }
  | { readonly type: 'accepted' }
  | { readonly type: 'refused' }
  | { readonly type: 'observed'; readonly state: Proposal['state'] };

export type ProposalWaitStep = {
  readonly wait: ProposalWait | null;
  readonly outcome: ProposalOutcome;
};

const NOT_WAITING: ProposalWaitStep = { wait: null, outcome: null };
const SENDING: ProposalWaitStep = { wait: 'sending', outcome: null };
const ACCEPTED: ProposalWaitStep = { wait: 'accepted', outcome: null };
const CREATED: ProposalWaitStep = { wait: null, outcome: 'created' };
const FAILED: ProposalWaitStep = { wait: null, outcome: 'failed' };

const OBSERVED_WHILE_SENDING = {
  open: SENDING,
  accepted: SENDING,
  created: CREATED,
  dismissed: NOT_WAITING,
  replaced: NOT_WAITING,
} satisfies Record<Proposal['state'], ProposalWaitStep>;

const OBSERVED_WHILE_ACCEPTED = {
  open: FAILED,
  accepted: ACCEPTED,
  created: CREATED,
  dismissed: NOT_WAITING,
  replaced: NOT_WAITING,
} satisfies Record<Proposal['state'], ProposalWaitStep>;

export const observedOf = (
  proposal: Pick<Proposal, 'state' | 'taskId'>,
): Proposal['state'] =>
  proposal.state === 'created' && !nonEmpty(proposal.taskId)
    ? 'accepted'
    : proposal.state;

export const proposalWaitMachine = (
  wait: ProposalWait | null,
  event: ProposalWaitEvent,
): ProposalWaitStep => {
  switch (wait) {
    case null:
      return event.type === 'sent' ? SENDING : NOT_WAITING;
    case 'sending':
      if (event.type === 'observed') {
        return OBSERVED_WHILE_SENDING[event.state];
      }
      if (event.type === 'accepted') {
        return ACCEPTED;
      }
      return event.type === 'refused' ? NOT_WAITING : SENDING;
    case 'accepted':
      return event.type === 'observed'
        ? OBSERVED_WHILE_ACCEPTED[event.state]
        : ACCEPTED;
  }
};
