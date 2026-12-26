import type { TaskCorrectionDto } from '@maintenance/application/dto/maintenance.dto';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { ListTaskCorrectionsQuery } from '@maintenance/application/queries/list-task-corrections.query';
import type { MaintenanceAccess } from '@maintenance/application/services/maintenance-access.service';
import { taskCorrectionOf } from '@maintenance/application/services/team-corrections.service';
import { NotOnTeamError } from '@maintenance/domain/exceptions/not-on-team.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ListTaskCorrectionsHandler implements QueryHandlerPort<
  ListTaskCorrectionsQuery,
  readonly TaskCorrectionDto[]
> {
  constructor(
    private readonly access: MaintenanceAccess,
    private readonly work: Pick<WorkPort, 'task'>,
    private readonly corrections: Pick<
      CorrectionRepository,
      'ofTask' | 'causeUnknownOf'
    >,
  ) {}

  async execute(
    query: ListTaskCorrectionsQuery,
  ): Promise<readonly TaskCorrectionDto[]> {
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

      const shown = (await this.corrections.ofTask(task.id)).filter(
        (each) => each.shownToTeam,
      );
      const unknown = await this.corrections.causeUnknownOf(
        shown.map((each) => each.id),
      );

      const mayChange = await this.access.mayAct(teamId, viewer.by);

      return shown.map((each) => taskCorrectionOf(each, unknown, mayChange));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
