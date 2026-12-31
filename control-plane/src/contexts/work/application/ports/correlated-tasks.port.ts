import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Happened } from '@work/application/contracts/happenings.contract';
import type { OpenTaskOfTeam } from '@work/application/ports/happening-origins.port';

export interface CorrelatedTasksPort {
  // The open tasks with one of these branches or marks, oldest first. Locks nothing.
  openWith(
    workspaceId: WorkspaceId,
    about: readonly Happened['correlationKeys'][],
  ): Promise<readonly OpenTaskOfTeam[]>;
}
