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

  // Its creation may still be to come, so an edit or a deletion heard of first is stored too.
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

    const siblings = await this.comments.ofTask(task.id);

    // An edited copy no longer says what Spotlight sent, so its place alone has to do.
    const own = siblings.some((each) =>
      action === 'created'
        ? each.isOwnPostedCopy(anchor, comment.body)
        : each.mayBeCopiedAt(anchor),
    );

    if (own) {
      return;
    }

    const parent =
      comment.inReplyToId === null
        ? null
        : await this.comments.onGitHub(workspaceId, comment.inReplyToId);

    const stored = ReviewComment.receive({
      id: ReviewCommentId.of(this.ids.generate()),
      workspaceId,
      taskId: task.id,
      anchor,
      body: comment.body,
      author: ReviewAuthor.onGitHub(comment.login),
      inReplyTo: parent,
      answersOnGitHub: comment.inReplyToId,
      github: { id: comment.id, url: comment.url },
      at: comment.writtenAt ?? this.clock.now(),
      editedAt: action === 'edited' ? this.clock.now() : null,
      changedOnGitHubAt: comment.updatedAt,
    });

    await this.comments.add(
      action === 'deleted' ? stored.deletedOnGitHub() : stored,
    );

    // Those that answered it before Spotlight heard of it, with the answers they got since.
    const answers = siblings.filter(
      (each) => each.answersOnGitHub === comment.id,
    );

    for (const each of siblings) {
      if (answers.some((answer) => answer.threadRoot.equals(each.threadRoot))) {
        await this.comments.save(each.threadedUnder(stored));
      }
    }
  }
}
