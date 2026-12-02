import type { PullRequestSummariesPort } from '@github/application/ports/pull-request-summaries.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskPullRequestSummary } from '@work/application/dto/task-pull-request.dto';
import type { TaskPullRequestSummariesPort } from '@work/application/ports/task-pull-request-summaries.port';

const PICTURE_SIZE = 64;

const pictureOf = (author: string | null, bot: boolean): string | null =>
  nonEmpty(author) && !bot
    ? `https://github.com/${encodeURIComponent(author)}.png?size=${PICTURE_SIZE}`
    : null;

export class GitHubTaskPullRequestSummaries implements TaskPullRequestSummariesPort {
  constructor(private readonly summaries: PullRequestSummariesPort) {}

  async of(
    workspaceId: WorkspaceId,
    urls: readonly PullRequestUrl[],
  ): Promise<ReadonlyMap<string, TaskPullRequestSummary>> {
    const found = await this.summaries.of(workspaceId, urls);

    return new Map(
      found.map((each) => [
        each.url,
        {
          state: each.state,
          title: each.title,
          author: each.author,
          authorImage: pictureOf(each.author, each.authorIsBot),
          additions: each.additions,
          deletions: each.deletions,
          changedFiles: each.changedFiles,
          updatedAt: each.updatedAt,
          checks: each.checks && {
            state: each.checks.state,
            failed: [...each.checks.failed],
          },
        },
      ]),
    );
  }
}
