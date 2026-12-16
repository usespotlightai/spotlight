import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  BoardPullRequestDto,
  TaskPullRequestDto,
} from '@work/application/dto/task-pull-request.dto';
import type { TaskPullRequestSummariesPort } from '@work/application/ports/task-pull-request-summaries.port';
import type { TaskReaderPort } from '@work/application/ports/task-reader.port';
import type {
  ListBoardPullRequestsQuery,
  ListTaskPullRequestsQuery,
} from '@work/application/queries/list-task-pull-requests.query';
import type { WorkAccess } from '@work/application/services/work-access.service';

export class ListTaskPullRequestsHandler implements QueryHandlerPort<
  ListTaskPullRequestsQuery,
  TaskPullRequestDto[] | null
> {
  constructor(
    private readonly tasks: TaskReaderPort,
    private readonly summaries: TaskPullRequestSummariesPort,
    private readonly access: WorkAccess,
  ) {}

  async execute(
    query: ListTaskPullRequestsQuery,
  ): Promise<TaskPullRequestDto[] | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const team = await this.access.seenTeam(
        teamId,
        UserId.of(query.viewerId),
      );
      const task =
        team && (await this.tasks.findInTeam(teamId, TaskId.of(query.taskId)));

      if (!team || !task) {
        return null;
      }

      const known = await this.summaries.of(
        team.workspaceId,
        task.pullRequests.map((url) => PullRequestUrl.of(url)),
      );

      return task.pullRequests.map((url) => ({
        url,
        summary: known.get(url) ?? null,
      }));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}

export class ListBoardPullRequestsHandler implements QueryHandlerPort<
  ListBoardPullRequestsQuery,
  BoardPullRequestDto[] | null
> {
  constructor(
    private readonly tasks: TaskReaderPort,
    private readonly summaries: TaskPullRequestSummariesPort,
    private readonly access: WorkAccess,
  ) {}

  async execute(
    query: ListBoardPullRequestsQuery,
  ): Promise<BoardPullRequestDto[] | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const viewer = UserId.of(query.viewerId);
      const [standing, team] = await Promise.all([
        this.access.standingOn(teamId, viewer),
        this.access.seenTeam(teamId, viewer),
      ]);

      if (!standing.seesTasks || !team) {
        return null;
      }

      const { items } = await this.tasks.listForTeam(teamId, {
        state: 'board',
        search: null,
      });
      const linked = items.flatMap((task) =>
        task.pullRequests.map((url) => ({ taskId: task.id, url })),
      );

      if (linked.length === 0) {
        return [];
      }

      const known = await this.summaries.of(
        team.workspaceId,
        [...new Set(linked.map(({ url }) => url))].map((url) =>
          PullRequestUrl.of(url),
        ),
      );

      return linked.map(({ taskId, url }) => ({
        taskId,
        url,
        summary: known.get(url) ?? null,
      }));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
