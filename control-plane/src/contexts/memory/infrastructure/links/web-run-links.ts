import type { WorkspaceDirectoryPort } from '@identity/application/ports/workspace-directory.port';
import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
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

  async runPage(
    workspaceId: WorkspaceId,
    teamId: TeamId,
    runId: RunId,
  ): Promise<string | null> {
    const workspace = await this.workspaces.find(workspaceId);

    return workspace
      ? [
          this.base,
          ...[
            'w',
            workspace.slug,
            'team',
            teamId.value,
            'runs',
            runId.value,
          ].map(encodeURIComponent),
        ].join('/')
      : null;
  }
}
