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
    memoryIds: readonly string[],
  ): Promise<readonly UsageMemory[]>;

  latestReviewOf(
    owner: MemoryOwner,
    memoryId: string,
  ): Promise<MemoryReview | null>;

  reviewIn(
    owner: MemoryOwner,
    change: { readonly memoryId: string; readonly upkeepId: string },
  ): Promise<MemoryReview | null>;
}
