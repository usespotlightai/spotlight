import { distinct } from '@shared-kernel/domain/distinct';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Happened } from '@work/application/contracts/happenings.contract';
import type { AgentCausedTasksPort } from '@work/application/ports/agent-caused-tasks.port';
import type { HappeningOriginsPort } from '@work/application/ports/happening-origins.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';

export class HappeningOrigins implements HappeningOriginsPort {
  constructor(
    private readonly tasks: AgentCausedTasksPort,
    private readonly lines: LineMapsPort,
  ) {}

  isFromAgent(
    workspaceId: WorkspaceId,
    { branch, marks }: Happened['correlationKeys'],
  ): Promise<boolean> {
    return this.tasks.anyWith(workspaceId, branch, marks);
  }

  async teamsIn(
    workspaceId: WorkspaceId,
    repository: Repository,
  ): Promise<readonly TeamId[]> {
    const lines = await this.lines.ofWorkspace(workspaceId);

    return distinct(
      lines.filter((line) => line.names(repository)).map((line) => line.teamId),
    );
  }
}
