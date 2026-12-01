import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  TaskPullRequestDto,
  TaskPullRequestSummary,
} from '@work/application/dto/task-pull-request.dto';
import type { PullRequestChecksPort } from '@work/application/ports/pull-request-checks.port';
import type { TaskPullRequestSummariesPort } from '@work/application/ports/task-pull-request-summaries.port';
import type { TaskReaderPort } from '@work/application/ports/task-reader.port';
import type { ListTaskPullRequestsQuery } from '@work/application/queries/list-task-pull-requests.query';
import type { WorkAccess } from '@work/application/services/work-access.service';

// Checks matter only until a person merges or closes the pull request, so a settled one is not read from GitHub.
const unsettled = (summary: TaskPullRequestSummary | undefined): boolean =>
  summary?.state !== 'merged' && summary?.state !== 'closed';

export class ListTaskPullRequestsHandler implements QueryHandlerPort<
  ListTaskPullRequestsQuery,
  TaskPullRequestDto[] | null
> {
  constructor(
    private readonly tasks: TaskReaderPort,
    private readonly summaries: TaskPullRequestSummariesPort,
    private readonly access: WorkAccess,
    private readonly checks: PullRequestChecksPort,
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

      const urls = task.pullRequests.map((url) => PullRequestUrl.of(url));
      const known = await this.summaries.of(team.workspaceId, urls);
      const checked = await this.checks.onHeads(
        team.workspaceId,
        urls.filter((url) => unsettled(known.get(url.value))),
      );

      return task.pullRequests.map((url) => {
        const checks = checked.find((each) => each.pullRequest.value === url);

        return {
          url,
          summary: known.get(url) ?? null,
          checks: checks
            ? { state: checks.state, failed: checks.failed }
            : null,
        };
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
