import { distinct } from '@shared-kernel/domain/distinct';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Happened } from '@work/application/contracts/happenings.contract';
import type { AgentCausedTasksPort } from '@work/application/ports/agent-caused-tasks.port';
import type { CorrelatedTasksPort } from '@work/application/ports/correlated-tasks.port';
import type {
  HappeningOriginsPort,
  OpenTaskOfTeam,
} from '@work/application/ports/happening-origins.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';

export class HappeningOrigins implements HappeningOriginsPort {
  constructor(
    private readonly tasks: AgentCausedTasksPort,
    private readonly correlated: CorrelatedTasksPort,
    private readonly lines: LineMapsPort,
  ) {}

  isFromAgent(
    workspaceId: WorkspaceId,
    { branch, marks }: Happened['correlationKeys'],
  ): Promise<boolean> {
    return this.tasks.anyWith(workspaceId, branch, marks);
  }

  openTasksOf(
    workspaceId: WorkspaceId,
    about: readonly Happened['correlationKeys'][],
  ): Promise<readonly OpenTaskOfTeam[]> {
    return this.correlated.openWith(workspaceId, about);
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
