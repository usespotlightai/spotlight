import type { WorkspaceDirectoryPort } from '@identity/application/ports/workspace-directory.port';
import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class WebRunLinks implements RunLinksPort {
  private readonly base: string;

  constructor(
    base: string,
    private readonly workspaces: WorkspaceDirectoryPort,
  ) {
    this.base = base.replace(/\/+$/, '');
  }

  runPage(
    workspaceId: WorkspaceId,
    teamId: TeamId,
    runId: RunId,
  ): Promise<string | null> {
    return this.page(workspaceId, 'team', teamId.value, 'runs', runId.value);
  }

  taskPage(
    workspaceId: WorkspaceId,
    teamId: TeamId,
    taskId: TaskId,
  ): Promise<string | null> {
    return this.page(workspaceId, 'team', teamId.value, 'tasks', taskId.value);
  }

  private async page(
    workspaceId: WorkspaceId,
    ...within: readonly string[]
  ): Promise<string | null> {
    const workspace = await this.workspaces.find(workspaceId);

    return workspace
      ? [
          this.base,
          ...['w', workspace.slug, ...within].map(encodeURIComponent),
        ].join('/')
      : null;
  }
}
