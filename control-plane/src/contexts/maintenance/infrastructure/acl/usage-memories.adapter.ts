import type {
  MemoryOwner,
  UsageMemoriesPort,
} from '@maintenance/application/ports/usage-memories.port';
import type {
  MemoryReview,
  UsageMemory,
} from '@maintenance/domain/value-objects/usage-run';
import type { ProposedMemoriesPort } from '@memory/application/ports/proposed-memories.port';
import type {
  RetirementProposalsPort,
  RetirementReview,
} from '@memory/application/ports/retirement-proposals.port';
import type { TeamMemoryUsePort } from '@memory/application/ports/team-memory-use.port';

const reviewOf = (review: RetirementReview): MemoryReview => {
  if (review.state !== 'rejected') {
    return review;
  }

  return {
    state: 'rejected',
    pullRequest: review.pullRequest,
    decidedAt: review.decidedAt,
    heldUntil: review.heldUntil,
  };
};

export class UsageMemories implements UsageMemoriesPort {
  constructor(
    private readonly memories: TeamMemoryUsePort,
    private readonly proposals: ProposedMemoriesPort,
    private readonly retirements: RetirementProposalsPort,
  ) {}

  async ofTeam(
    owner: MemoryOwner,
    revisionIds: readonly string[],
  ): Promise<readonly UsageMemory[]> {
    return (
      await this.memories.standing(
        owner.workspaceId.value,
        owner.teamId.value,
        revisionIds,
      )
    ).map((each) => ({
      id: each.revisionId,
      key: each.key,
      body: each.body,
      standing: each.standing,
      standingSince: each.standingSince,
    }));
  }

  async standingSinceOf(
    owner: MemoryOwner,
    proposalIds: readonly string[],
  ): Promise<ReadonlyMap<string, Date>> {
    return new Map(
      (await this.proposals.standingOf(owner.teamId.value, proposalIds)).map(
        (each) => [each.proposalId, each.standingSince],
      ),
    );
  }

  async latestReviewsOf(
    owner: MemoryOwner,
    revisionIds: readonly string[],
  ): Promise<ReadonlyMap<string, MemoryReview>> {
    const latest = await this.retirements.latestReviewsOf(
      owner.teamId.value,
      revisionIds,
    );

    return new Map(
      [...latest].map(([revisionId, each]) => [revisionId, reviewOf(each)]),
    );
  }

  async reviewIn(
    owner: MemoryOwner,
    change: { readonly revisionId: string; readonly retirementId: string },
  ): Promise<MemoryReview | null> {
    const review = await this.retirements.reviewIn(
      { teamId: owner.teamId.value, revisionId: change.revisionId },
      change.retirementId,
    );

    return review && reviewOf(review);
  }
}
