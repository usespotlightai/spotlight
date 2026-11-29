import type {
  MemoryUpkeepResponseDto,
  UpkeepProposalResponseDto,
} from '@/lib/api';
import {
  type ApprovalStatus,
  DISMISSED,
  NO_LONGER_APPLIES,
} from '@/lib/approval-status';
import { teamSectionPath } from '@/lib/team';

export type MemoryUpkeep = MemoryUpkeepResponseDto;

export type UpkeepProposal = UpkeepProposalResponseDto;

export type UpkeepDecision = 'approved' | 'rejected';

export const memoryUpkeepPath = (
  slug: string,
  teamId: string,
  upkeepId: string,
): string => `${teamSectionPath(slug, teamId, 'memory')}/upkeep/${upkeepId}`;

const FINDINGS: Record<UpkeepProposal['finding'], string> = {
  'path-gone': 'the paths it names are gone',
  'repository-gone': 'the team no longer works in its repository',
  unused: 'no run used it in 90 days',
  wrong: 'another memory says otherwise',
  'no-effect': 'runs with it end no better than runs without it',
  overlap: 'these memories say the same thing',
};

export const findingOf = (proposal: UpkeepProposal): string =>
  FINDINGS[proposal.finding];

const handles = (proposal: UpkeepProposal): string => {
  const named = proposal.memories.map((each) => each.handle);

  return named.length > 1
    ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`
    : (named[0] ?? '');
};

const PAST: Record<UpkeepProposal['change'], string> = {
  retire: 'Retired',
  merge: 'Merged',
};

const stale = (proposal: UpkeepProposal): boolean =>
  proposal.state === 'lapsed' ||
  (proposal.state === 'pending' && proposal.inactiveMemories.length > 0);

export const changeTitleOf = (proposal: UpkeepProposal): string => {
  const named = handles(proposal);

  if (stale(proposal)) {
    return NO_LONGER_APPLIES;
  }

  switch (proposal.state) {
    case 'pending':
      return proposal.change === 'merge'
        ? `Merge ${named}?`
        : `Retire ${named}?`;
    case 'lapsed':
      return NO_LONGER_APPLIES;
    case 'rejected':
      return DISMISSED;
    case 'approved':
    case 'applied':
      return `${PAST[proposal.change]} ${named}`;
  }
};

const STATUSES: Record<UpkeepProposal['state'], ApprovalStatus> = {
  pending: 'pending',
  approved: 'approved',
  applied: 'approved',
  rejected: 'dismissed',
  lapsed: 'dismissed',
};

export const changeStatusOf = (proposal: UpkeepProposal): ApprovalStatus =>
  stale(proposal) ? 'dismissed' : STATUSES[proposal.state];

export const stillPending = (upkeep: MemoryUpkeep): number =>
  upkeep.proposals.filter((each) => each.state === 'pending').length;
