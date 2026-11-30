import type {
  MemoryOwner,
  UsageMemoriesPort,
} from '@maintenance/application/ports/usage-memories.port';
import type {
  MemoryReview,
  UsageMemory,
} from '@maintenance/domain/value-objects/usage-run';
import type {
  RetirementProposalsPort,
  RetirementReview,
} from '@memory/application/ports/retirement-proposals.port';
import type { TeamMemoryUsePort } from '@memory/application/ports/team-memory-use.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const reviewOf = (review: RetirementReview): MemoryReview => {
  if (review.state !== 'rejected') {
    return review;
  }

  return {
    state: 'rejected',
    decidedAt: review.decidedAt,
    decidedBy: UserId.of(review.decidedBy),
    heldUntil: review.heldUntil,
  };
};

export class UsageMemories implements UsageMemoriesPort {
  constructor(
    private readonly memories: TeamMemoryUsePort,
    private readonly retirements: RetirementProposalsPort,
  ) {}

  async ofTeam(
    owner: MemoryOwner,
    memoryIds: readonly string[],
  ): Promise<readonly UsageMemory[]> {
    return (
      await this.memories.standing(
        owner.workspaceId.value,
        owner.teamId.value,
        memoryIds,
      )
    ).map((each) => ({
      id: each.memoryId,
      handle: each.handle,
      body: each.body,
      active: each.active,
      activeSince: each.activeSince,
    }));
  }

  async latestReviewsOf(
    owner: MemoryOwner,
    memoryIds: readonly string[],
  ): Promise<ReadonlyMap<string, MemoryReview>> {
    const latest = await this.retirements.latestReviewsOf(
      owner.teamId.value,
      memoryIds,
    );

    return new Map(
      [...latest].map(([memoryId, each]) => [memoryId, reviewOf(each)]),
    );
  }

  async reviewIn(
    owner: MemoryOwner,
    change: { readonly memoryId: string; readonly upkeepId: string },
  ): Promise<MemoryReview | null> {
    const review = await this.retirements.reviewIn(
      { teamId: owner.teamId.value, memoryId: change.memoryId },
      change.upkeepId,
    );

    return review && reviewOf(review);
  }
}
