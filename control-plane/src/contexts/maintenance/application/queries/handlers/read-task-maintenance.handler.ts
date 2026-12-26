import type { PatternDetailDto } from '@maintenance/application/dto/maintenance.dto';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { ReadTaskMaintenanceQuery } from '@maintenance/application/queries/read-task-maintenance.query';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import type { PatternViews } from '@maintenance/application/services/pattern-views.service';
import { NotOnTeamError } from '@maintenance/domain/exceptions/not-on-team.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ReadTaskMaintenanceHandler implements QueryHandlerPort<
  ReadTaskMaintenanceQuery,
  PatternDetailDto | null
> {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly work: WorkPort,
    private readonly patterns: PatternRepository,
    private readonly views: PatternViews,
  ) {}

  async execute(
    query: ReadTaskMaintenanceQuery,
  ): Promise<PatternDetailDto | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const viewer = await this.access.forTeam(
        teamId,
        UserId.of(query.viewerId),
      );
      const task = await this.work.task(TaskId.of(query.taskId));

      if (
        !task?.teamId.equals(teamId) ||
        !task.workspaceId.equals(viewer.workspaceId)
      ) {
        throw new NotOnTeamError(query.teamId);
      }

      const pattern = await this.patterns.fixedIn(task.id);

      return pattern
        ? await this.views.detail(
            pattern,
            await this.access.mayFile(pattern.teamId, viewer.by),
          )
        : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
