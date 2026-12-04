import type { SandboxServersPort } from '@runners/application/ports/sandbox-servers.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { TaskServerDto } from '@work/application/dto/task-server.dto';
import type { TaskReaderPort } from '@work/application/ports/task-reader.port';
import type { ListTaskServersQuery } from '@work/application/queries/list-task-servers.query';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { WorkRequesters } from '@work/application/services/work-requesters';

export class ListTaskServersHandler implements QueryHandlerPort<
  ListTaskServersQuery,
  TaskServerDto[] | null
> {
  constructor(
    private readonly tasks: TaskReaderPort,
    private readonly servers: SandboxServersPort,
    private readonly access: WorkAccess,
  ) {}

  async execute(query: ListTaskServersQuery): Promise<TaskServerDto[] | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const taskId = TaskId.of(query.taskId);
      const team = await this.access.seenTeam(
        teamId,
        UserId.of(query.viewerId),
      );
      const task = team && (await this.tasks.findInTeam(teamId, taskId));

      if (!team || !task) {
        return null;
      }

      const listening = await this.servers.listeningIn(
        team.workspaceId.value,
        WorkRequesters.taskWorkingCopyKey(taskId),
      );

      return listening.map((each) => ({ ...each }));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
