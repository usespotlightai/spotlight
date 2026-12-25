import type { TaskProposalResponseDto } from '@/lib/api';
import type { Proposal } from '@/lib/chat';
import { t } from '@/lib/i18n';

export type TaskProposal = TaskProposalResponseDto;

export const waitedForIn = (
  proposals: readonly TaskProposal[],
  { proposal }: TaskProposal,
): string[] => [
  ...proposal.blockedBy.flatMap((number) => {
    const earlier = proposals.find((each) => each.number === number);

    return earlier ? [earlier.proposal.title] : [];
  }),
  ...proposal.blockedByTasks.map((each) => each.title),
];

export const replacementIn = (
  proposals: readonly TaskProposal[],
  { proposal }: TaskProposal,
): string | null =>
  proposals.find((each) => each.number === proposal.replacedBy)?.proposal
    .title ?? null;

export const decidedAmong = (
  proposals: readonly TaskProposal[],
  number: number,
  state: Proposal['state'],
): TaskProposal[] =>
  proposals.map((each) =>
    each.number === number
      ? { ...each, proposal: { ...each.proposal, state } }
      : each,
  );

export const ofRun = (
  proposals: readonly TaskProposal[],
  runId: string,
): TaskProposal[] => proposals.filter((each) => each.runId === runId);

export const taskProposalDecisionId = ({ number }: TaskProposal): string =>
  `task-proposal-${number}`;

export const proposedTasksSummary = (
  proposals: readonly TaskProposal[],
): string => {
  const open = proposals.filter(
    (each) => each.proposal.state === 'open',
  ).length;
  const proposed = t('board.taskProposal.thisRunProposedCountTasks', {
    count: proposals.length,
  });

  return open > 0
    ? t('board.taskProposal.proposedOpenToDecide', { proposed, open })
    : t('board.taskProposal.proposedAllDecided', { proposed });
};
