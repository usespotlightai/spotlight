import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { TaskProposalDto } from '@work/application/dto/task-proposal.dto';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskLookupReaderPort } from '@work/application/ports/task-lookup-reader.port';
import type { TaskProposalReaderPort } from '@work/application/ports/task-proposal-reader.port';
import type { ListTaskProposalsQuery } from '@work/application/queries/list-task-proposals.query';
import type { WorkAccess } from '@work/application/services/work-access.service';

export class ListTaskProposalsHandler implements QueryHandlerPort<
  ListTaskProposalsQuery,
  readonly TaskProposalDto[] | null
> {
  constructor(
    private readonly tasks: TaskLookupReaderPort,
    private readonly lines: Pick<LineMapsPort, 'findByStation'>,
    private readonly access: WorkAccess,
    private readonly proposals: TaskProposalReaderPort,
  ) {}

  async execute(
    query: ListTaskProposalsQuery,
  ): Promise<readonly TaskProposalDto[] | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const taskId = TaskId.of(query.taskId);
      const task = await this.tasks.find(taskId);
      const line = task ? await this.lines.findByStation(task.stationId) : null;

      if (
        !line?.teamId.equals(teamId) ||
        !(await this.access.standingOn(teamId, UserId.of(query.viewerId)))
          .seesTasks
      ) {
        return null;
      }

      return await this.proposals.ofTask(
        taskId,
        nonEmpty(query.runId) ? RunId.of(query.runId) : null,
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
