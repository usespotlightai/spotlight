import type { ReceivedReviewComment } from '@change-review/application/contracts/received-review-comment.contract';
import type { WorkPort } from '@change-review/application/ports/work.port';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

const anchorOf = (
  comment: ReceivedReviewComment['comment'],
  repository: RepositoryName | null,
): ReviewAnchor | null => {
  if (comment.subject === 'file') {
    return ReviewAnchor.onFile(comment.path, repository);
  }

  return comment.line === null
    ? null
    : ReviewAnchor.onLines({
        repository,
        path: comment.path,
        side: comment.side,
        line: comment.line,
        startLine: comment.startLine,
      });
};

export class ReceiveReviewComment {
  constructor(
    private readonly work: WorkPort,
    private readonly comments: ReviewCommentRepository,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async receive(received: ReceivedReviewComment): Promise<void> {
    const { workspaceId, comment } = received;

    await this.transaction.inTransaction(async () => {
      const known = await this.comments.onGitHub(workspaceId, comment.id);

      if (!known) {
        await this.received(received);
      } else if (received.action === 'edited') {
        await this.comments.save(
          known.editedOnGitHub(
            comment.body,
            this.clock.now(),
            comment.updatedAt,
          ),
        );
      } else if (received.action === 'deleted') {
        await this.comments.save(known.deletedOnGitHub());
      }
    });
  }

  private async received({
    workspaceId,
    action,
    pullRequest,
    comment,
  }: ReceivedReviewComment): Promise<void> {
    const on = PullRequestUrl.of(pullRequest);
    const task = await this.work.taskWithPullRequest(workspaceId, on);

    const anchor = anchorOf(comment, RepositoryName.ofPullRequest(on));

    if (!task || !anchor) {
      return;
    }

    const onTask = await this.comments.ofTask(task.id);
    const told = {
      action,
      anchor,
      body: comment.body,
      answers: comment.inReplyToId !== null,
    };

    if (onTask.some((each) => each.isCopiedBy(told))) {
      return;
    }

    const parent =
      comment.inReplyToId === null
        ? null
        : await this.comments.onGitHub(workspaceId, comment.inReplyToId);

    const now = this.clock.now();

    await this.comments.add(
      ReviewComment.receive({
        id: ReviewCommentId.of(this.ids.generate()),
        workspaceId,
        taskId: task.id,
        anchor,
        body: comment.body,
        author: ReviewAuthor.onGitHub(comment.login),
        inReplyTo: parent,
        answersOnGitHub: comment.inReplyToId,
        github: { id: comment.id, url: comment.url },
        at: comment.writtenAt ?? now,
        heardBy: { action, at: now },
        changedOnGitHubAt: comment.updatedAt,
      }),
    );
  }
}
