import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const DISMISSED_PROPOSAL_READER = Symbol('DISMISSED_PROPOSAL_READER');

export interface DismissedProposalReading {
  readonly title: string;
  readonly description: string | null;
  readonly dismissedAt: Date;
  readonly because: string | null;
}

export interface DismissedProposalReaderPort {
  // Newest first. Those of private chats stay there.
  ofTeam(
    teamId: TeamId,
    // Only those proposed before this time. Null for all.
    proposedBefore: Date | null,
    limit: number,
  ): Promise<readonly DismissedProposalReading[]>;
}
