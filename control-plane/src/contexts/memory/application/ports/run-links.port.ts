import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const RUN_LINKS = Symbol('MEMORY_RUN_LINKS');

export interface RunLinksPort {
  runPage(
    workspaceId: WorkspaceId,
    teamId: TeamId,
    runId: RunId,
  ): Promise<string | null>;

  taskPage(
    workspaceId: WorkspaceId,
    teamId: TeamId,
    taskId: TaskId,
  ): Promise<string | null>;
}
