import type { RepositoryRefusals } from '@maintenance/domain/aggregates/repository-refusals.aggregate';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const REPOSITORY_REFUSALS = Symbol('REPOSITORY_REFUSALS');

export interface RepositoryRefusalsRepository {
  // Locked, so two readings of a team's repositories are recorded one after the other.
  forTeamLocked(input: {
    readonly teamId: TeamId;
    readonly workspaceId: WorkspaceId;
  }): Promise<RepositoryRefusals>;

  save(refusals: RepositoryRefusals): Promise<void>;

  ofTeam(teamId: TeamId): Promise<RepositoryRefusals[]>;

  ofWorkspace(workspaceId: WorkspaceId): Promise<RepositoryRefusals[]>;

  remove(refusals: RepositoryRefusals): Promise<void>;
}
