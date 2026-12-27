import { namedDisputes } from '@change-review/application/mappers/named-disputes';
import type { CommentBodiesPort } from '@change-review/application/ports/comment-bodies.port';
import type { DecisionReaderPort } from '@change-review/application/ports/decision-reader.port';
import type { PeoplePort } from '@change-review/application/ports/people.port';
import type { ReviewLinksPort } from '@change-review/application/ports/review-links.port';
import type { WorkPort } from '@change-review/application/ports/work.port';
import type { WorkspacesPort } from '@change-review/application/ports/workspaces.port';
import {
  postedUntilCurrent,
  type PullRequestShare,
} from '@change-review/application/services/posted-until-current';
import { keepsDecisions } from '@change-review/domain/services/decision-policy';
import { sharedByPaths } from '@change-review/domain/services/pull-request-routing';
import type {
  PullRequestCommentsPort,
  StickyCommentPlace,
} from '@github/application/ports/pull-request-comments.port';
import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

type DecisionsShare = StickyCommentPlace & PullRequestShare;

export class PostDecisionsComment {
  constructor(
    private readonly decisions: DecisionReaderPort,
    private readonly work: WorkPort,
    private readonly workspaces: WorkspacesPort,
    private readonly connections: WorkspaceConnectionsPort,
    private readonly comments: PullRequestCommentsPort,
    private readonly links: ReviewLinksPort,
    private readonly people: PeoplePort,
    private readonly bodies: CommentBodiesPort,
  ) {}

  async ofTask(taskId: TaskId): Promise<void> {
    await postedUntilCurrent(
      () => this.commentsOf(taskId),
      ({ body, ...place }) =>
        body === null
          ? this.comments.delete(place)
          : this.comments.upsert({ ...place, body }),
    );
  }

  private async commentsOf(taskId: TaskId): Promise<DecisionsShare[]> {
    const task = await this.work.task(taskId);

    if (!task?.teamId || !keepsDecisions(task)) {
      return [];
    }

    const found = await this.decisions.ofTask(taskId);

    if (!found) {
      return [];
    }

    const shares = sharedByPaths(
      task,
      found.decisions,
      (decision) => decision.paths,
    ).flatMap(({ pullRequest, items }) => {
      const repository = pullRequest.repository;

      return repository ? [{ pullRequest, repository, decisions: items }] : [];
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

    const link = this.links.decisionsOf({
      slug,
      teamId: task.teamId,
      taskId,
    });

    return Promise.all(
      shares.map(async ({ pullRequest, repository, decisions }) => ({
        workspaceId: task.workspaceId,
        repository,
        pullRequest,
        marker: this.bodies.decisionsMarker,
        body:
          decisions.length === 0
            ? null
            : this.bodies.decisions(
                {
                  ...found,
                  decisions: await namedDisputes(decisions, this.people),
                },
                repository,
                link,
              ),
      })),
    );
  }
}
