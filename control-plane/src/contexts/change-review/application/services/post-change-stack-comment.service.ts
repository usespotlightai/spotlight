import type {
  ChangeStackReaderPort,
  ChangeStackSummary,
} from '@change-review/application/ports/change-stack-reader.port';
import type { CommentBodiesPort } from '@change-review/application/ports/comment-bodies.port';
import type { ReviewLinksPort } from '@change-review/application/ports/review-links.port';
import type { StickyCommentPosterPort } from '@change-review/application/ports/sticky-comment-poster.port';
import type { WorkPort } from '@change-review/application/ports/work.port';
import type { WorkspacesPort } from '@change-review/application/ports/workspaces.port';
import { postedUntilCurrent } from '@change-review/application/services/posted-until-current';
import { latestPerPullRequest } from '@change-review/domain/services/pull-request-routing';
import { actsOutsideSpotlight } from '@change-review/domain/services/trial-isolation';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { commentAfter } from '@change-review/domain/value-objects/stack-progress.vo';
import type {
  PullRequestCommentsPort,
  StickyComment,
} from '@github/application/ports/pull-request-comments.port';
import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export class PostChangeStackComment implements StickyCommentPosterPort {
  constructor(
    private readonly stacks: ChangeStackReaderPort,
    private readonly workspaces: WorkspacesPort,
    private readonly work: WorkPort,
    private readonly connections: WorkspaceConnectionsPort,
    private readonly comments: PullRequestCommentsPort,
    private readonly clock: ClockPort,
    private readonly links: ReviewLinksPort,
    private readonly bodies: CommentBodiesPort,
  ) {}

  async ofRun(runId: RunId): Promise<void> {
    const run = await this.work.run(runId);

    if (run?.taskId && actsOutsideSpotlight(run)) {
      await this.ofTask(run.taskId);
    }
  }

  async ofTask(taskId: TaskId): Promise<void> {
    await postedUntilCurrent(
      () => this.commentsOf(taskId),
      (comment) => this.comments.upsert(comment),
    );
  }

  private async commentsOf(taskId: TaskId): Promise<StickyComment[]> {
    const task = await this.work.task(taskId);

    if (!task?.teamId) {
      return [];
    }

    const { teamId } = task;
    const shares = latestPerPullRequest(
      task,
      await this.stacks.latestPerRepository(taskId, this.clock.now()),
      (stack) => RepositoryName.optional(stack.repository),
    ).flatMap(({ pullRequest, items }) => {
      const latest = firstOf(items);
      const repository = pullRequest.repository;

      return latest && commentAfter(latest) !== 'keep' && repository
        ? [{ pullRequest, repository, latest }]
        : [];
    });

    if (shares.length === 0) {
      return [];
    }

    const slug = await this.workspaces.slugOf(task.workspaceId);

    if (
      !nonEmpty(slug) ||
      !(await this.connections.isConnected(task.workspaceId))
    ) {
      return [];
    }

    return shares.map(({ pullRequest, repository, latest }) => ({
      workspaceId: task.workspaceId,
      repository,
      pullRequest,
      marker: this.bodies.changeStackMarker,
      body: this.bodyOf(
        latest,
        this.links.changeStackOf({
          slug,
          teamId,
          taskId: task.id,
          repository: latest.repository,
        }),
      ),
    }));
  }

  private bodyOf(stack: ChangeStackSummary, link: string): string {
    switch (commentAfter(stack)) {
      case 'failed':
        return this.bodies.changeStackFailed(link);
      case 'too-large':
        return this.bodies.changeStackTooLarge(link);
      case 'keep':
      case 'layers':
        return this.bodies.changeStack(stack, link);
    }
  }
}
