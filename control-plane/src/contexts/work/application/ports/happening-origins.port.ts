import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Happened } from '@work/application/contracts/happenings.contract';

export const HAPPENING_ORIGINS = Symbol('HAPPENING_ORIGINS');

/** Where in the workspace something that happened outside belongs. */
export interface HappeningOriginsPort {
  // Whether it happened to a task that an agent filed or proposed.
  isFromAgent(
    workspaceId: WorkspaceId,
    correlationKeys: Happened['correlationKeys'],
  ): Promise<boolean>;

  // The teams with a line that works in the repository.
  teamsIn(
    workspaceId: WorkspaceId,
    repository: Repository,
  ): Promise<readonly TeamId[]>;
}
