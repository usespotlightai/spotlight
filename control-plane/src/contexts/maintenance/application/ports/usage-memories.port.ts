import type {
  MemoryReview,
  UsageMemory,
} from '@maintenance/domain/value-objects/usage-run';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const USAGE_MEMORIES = Symbol('MAINTENANCE_USAGE_MEMORIES');

export interface MemoryOwner {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
}

export interface UsageMemoriesPort {
  ofTeam(
    owner: MemoryOwner,
    revisionIds: readonly string[],
  ): Promise<readonly UsageMemory[]>;

  /** Since when the memory each proposal became stands, for the proposals whose memory stands now. */
  standingSinceOf(
    owner: MemoryOwner,
    proposalIds: readonly string[],
  ): Promise<ReadonlyMap<string, Date>>;

  latestReviewsOf(
    owner: MemoryOwner,
    revisionIds: readonly string[],
  ): Promise<ReadonlyMap<string, MemoryReview>>;

  reviewIn(
    owner: MemoryOwner,
    change: { readonly revisionId: string; readonly retirementId: string },
  ): Promise<MemoryReview | null>;
}
