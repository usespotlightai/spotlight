import { ReviewPostingFailedError } from '@change-review/application/errors/review-posting-failed.error';
import type { PeoplePort } from '@change-review/application/ports/people.port';
import type {
  LeasedReviewDelivery,
  ReviewDeliveriesPort,
} from '@change-review/application/ports/review-deliveries.port';
import type { ReviewDeliveryWorkPort } from '@change-review/application/ports/review-delivery-work.port';
import {
  type PostingTarget,
  type ReviewPostingPort,
  SPOTLIGHT_POSTER,
} from '@change-review/application/ports/review-posting.port';
import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import type { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import { ReviewCommentVersionConflictError } from '@change-review/domain/exceptions/review-comment-version-conflict.error';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import type { ReviewRepository } from '@change-review/domain/repositories/review.repository';
import {
  type PullRequestRoute,
  pullRequestsOf,
  routeOfComment,
  routeOfReview,
} from '@change-review/domain/services/pull-request-routing';
import type { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { DeliveryAttempts } from '@change-review/domain/value-objects/delivery-attempts.vo';
import {
  DeliveryFailure,
  type DeliveryFailureCode,
} from '@change-review/domain/value-objects/delivery-failure.vo';
import type { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const AT_A_TIME = 10;

const LEASE_MS = 10 * 60 * 1000;

const MAX_SAVE_ATTEMPTS = 5;

class NoPullRequestYet extends Error {
  constructor() {
    super('The task has no pull request yet.');
  }
}

class SubjectGone extends Error {
  constructor() {
    super('The review or comment to deliver no longer exists.');
  }
}

class LeaseLost extends Error {
  constructor() {
    super('Another worker holds the delivery now.');
  }
}

class DeliveryFailed extends Error {
  readonly failure: DeliveryFailure;

  constructor(code: DeliveryFailureCode) {
    super(`Delivering to GitHub failed: ${code}`);
    this.failure = DeliveryFailure.of(code);
  }
}

type Poster = (
  author: ReviewAuthor,
  route: PullRequestRoute,
) => Promise<PostingTarget>;

const failureOf = (error: unknown): DeliveryFailure =>
  error instanceof DeliveryFailed || error instanceof ReviewPostingFailedError
    ? error.failure
    : DeliveryFailure.of('unexpected');

export class DeliverReviews implements ReviewDeliveryWorkPort {
  constructor(
    private readonly deliveries: ReviewDeliveriesPort,
    private readonly reviews: ReviewRepository,
    private readonly comments: ReviewCommentRepository,
    private readonly work: WorkPort,
    private readonly connections: WorkspaceConnectionsPort,
    private readonly people: PeoplePort,
    private readonly github: ReviewPostingPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
  ) {}

  async deliverDue(): Promise<void> {
    for (let turn = 0; turn < AT_A_TIME; turn += 1) {
      const delivered = await this.deliverNext();

      if (!delivered) {
        return;
      }
    }
  }

  private async deliverNext(): Promise<boolean> {
    const now = this.clock.now();
    const delivery = await this.deliveries.leaseDue(
      now,
      new Date(now.getTime() + LEASE_MS),
    );

    if (!delivery) {
      return false;
    }

    try {
      await this.deliver(delivery);
      await this.deliveries.delivered(delivery);
    } catch (error) {
      await this.recordFailure(delivery, error, now);
    }

    return true;
  }

  private async recordFailure(
    delivery: LeasedReviewDelivery,
    error: unknown,
    now: Date,
  ): Promise<void> {
    if (error instanceof LeaseLost) {
      this.logger.info(
        { deliveryId: delivery.id, kind: delivery.kind },
        'Leaving a review delivery to the worker that holds it',
      );
      return;
    }

    const attempts = DeliveryAttempts.of(delivery.attempts);

    if (error instanceof NoPullRequestYet) {
      await this.deliveries.retry(delivery, attempts.untilPullRequest(now));
      return;
    }

    const failure = error instanceof SubjectGone ? null : failureOf(error);
    const retry = failure && attempts.retryAfter(failure, now);

    if (retry && failure.recovery === 'waits-for-thread') {
      await this.deliveries.retry(delivery, retry);
      return;
    }

    this.logger.warn(
      {
        deliveryId: delivery.id,
        kind: delivery.kind,
        attempts: delivery.attempts,
        err: error,
      },
      'Delivering a review to GitHub',
    );

    if (retry) {
      await this.deliveries.retry(delivery, retry);
      return;
    }

    if (failure) {
      await this.markNotSent(delivery, failure);
    }
    await this.deliveries.failed(delivery);
    this.reports.report(error, {
      source: 'Delivering reviews to GitHub',
      workspaceId: delivery.workspaceId.value,
      taskId: delivery.taskId.value,
    });
  }

  private async markNotSent(
    delivery: LeasedReviewDelivery,
    failure: DeliveryFailure,
  ): Promise<void> {
    if (delivery.kind === 'review') {
      const review = await this.reviews.find(delivery.subject);

      if (review) {
        await this.reviews.save(review.failedToPost(failure));
      }
      return;
    }

    const id = delivery.subject;

    if (delivery.kind === 'reply' || delivery.kind === 'file') {
      await this.saveWithRetry(id, (comment) => comment.notPosted(failure));
    } else if (delivery.kind === 'edit') {
      await this.saveWithRetry(id, (comment) => comment.editNotSent());
    }
  }

  private async deliver(delivery: LeasedReviewDelivery): Promise<void> {
    const task = await this.work.task(delivery.taskId);

    if (!task) {
      throw new DeliveryFailed('task-deleted');
    }
    if (pullRequestsOf(task).length === 0) {
      throw new NoPullRequestYet();
    }

    if (!(await this.connections.isConnected(task.workspaceId))) {
      throw new DeliveryFailed('not-connected');
    }

    const on: Poster = async (author, route) => {
      if (route.kind === 'waiting') {
        throw new NoPullRequestYet();
      }
      if (route.kind === 'ambiguous') {
        throw new DeliveryFailed('pull-request-ambiguous');
      }

      return {
        workspaceId: task.workspaceId,
        pullRequest: route.pullRequest,
        by: author.userId
          ? {
              kind: 'person',
              userId: author.userId,
              name:
                (await this.people.find(author.userId))?.name ??
                author.name.value,
            }
          : SPOTLIGHT_POSTER,
      };
    };

    if (delivery.kind === 'review') {
      await this.postReview(delivery, task, on);
      return;
    }

    const comment = await this.comments.find(delivery.subject);

    if (!comment) {
      throw new SubjectGone();
    }
    if (!comment.deliveredAlone) {
      return;
    }

    if (delivery.kind === 'reply') {
      await this.postReply(delivery, comment, task, on);
      return;
    }

    const target = await on(comment.author, routeOfComment(task, comment));

    if (delivery.kind === 'file') {
      await this.postOnFile(delivery, comment, target);
      return;
    }

    if (!comment.github) {
      throw new DeliveryFailed('never-on-github');
    }

    if (delivery.kind === 'edit') {
      const body = comment.body;

      await this.github.edit({
        ...target,
        commentId: comment.github.id,
        body,
      });
      await this.saveWithRetry(comment.id, (latest) => latest.editSent(body));
      return;
    }

    await this.github.remove({
      ...target,
      commentId: comment.github.id,
    });
  }

  private async postReview(
    delivery: Extract<LeasedReviewDelivery, { kind: 'review' }>,
    task: ReviewedTask,
    on: Poster,
  ): Promise<void> {
    const review = await this.reviews.find(delivery.subject);

    if (!review) {
      throw new SubjectGone();
    }
    if (review.state !== 'submitted') {
      return;
    }
    // It may be on GitHub, so it is not discarded either, whatever its author deleted since.
    if (delivery.sendingSince) {
      throw new DeliveryFailed('not-recorded');
    }

    const comments = await Promise.all(
      review.comments.map((id) => this.comments.find(id)),
    );
    const plan = review.postingPlan(comments);

    if (plan.empty) {
      await this.reviews.save(review.discard(comments));
      return;
    }

    const author = await on(review.author, routeOfReview(task, review));
    const head = await this.github.headOf(author);
    const postedOn = (at: CommitSha) =>
      this.github.submit({
        ...author,
        ...review.postingOn(at),
        comments: plan.onLines.flatMap((comment) =>
          comment.anchor.lines
            ? [
                {
                  path: comment.anchor.path.value,
                  side: comment.anchor.lines.side,
                  line: comment.anchor.lines.line,
                  startLine: comment.anchor.lines.startLine,
                  body: comment.sentBody ?? comment.body,
                },
              ]
            : [],
        ),
        onFiles: plan.onFiles.map((comment) => ({
          path: comment.anchor.path.value,
          body: comment.sentBody ?? comment.body,
        })),
      });
    const submitted = await this.sent(delivery, async () => {
      try {
        return await postedOn(head);
      } catch (error) {
        const now = await this.headSinceRefusal(error, author);

        if (!now || now.equals(head)) {
          throw error;
        }
        return postedOn(now);
      }
    });

    try {
      await this.reviews.save(
        review.postedAs({
          githubId: submitted.githubId,
          verdictOnGitHub: submitted.verdict,
          comments,
          onLinesOnGitHub: submitted.comments,
          now: this.clock.now(),
        }),
      );
    } catch (error) {
      this.logger.warn(
        { deliveryId: delivery.id, err: error },
        'Recording a review posted to GitHub',
      );
      throw new DeliveryFailed('not-recorded');
    }
  }

  // A force push can take the commit away between the reading of the head and the posting. A refusal is always of the review itself, as nothing that fails once GitHub took it counts as one. So the review can go to the new head.
  private async headSinceRefusal(
    error: unknown,
    author: PostingTarget,
  ): Promise<CommitSha | null> {
    const refused =
      error instanceof ReviewPostingFailedError &&
      error.failure.code === 'github-rejected';

    return refused ? this.github.headOf(author).catch(() => null) : null;
  }

  private async sent<T>(
    delivery: LeasedReviewDelivery,
    post: () => Promise<T>,
  ): Promise<T> {
    if (delivery.sendingSince) {
      throw new DeliveryFailed('not-recorded');
    }

    if (!(await this.deliveries.sending(delivery, this.clock.now()))) {
      throw new LeaseLost();
    }

    try {
      return await post();
    } catch (error) {
      if (error instanceof ReviewPostingFailedError && error.outcomeUnknown) {
        throw new DeliveryFailed('not-recorded');
      }
      throw error;
    }
  }

  private async postReply(
    delivery: LeasedReviewDelivery,
    reply: ReviewComment,
    task: ReviewedTask,
    on: Poster,
  ): Promise<void> {
    if (!reply.sending) {
      return;
    }
    if (reply.state === 'deleted') {
      await this.saveWithRetry(reply.id, (latest) => latest.postedAs(null));
      return;
    }

    const parent = reply.replyTo
      ? await this.comments.find(reply.replyTo)
      : null;

    if (!parent || parent.state === 'deleted') {
      throw new DeliveryFailed('parent-deleted');
    }
    if (parent.sending) {
      throw new DeliveryFailed('parent-not-on-github');
    }

    const thread = parent.threadOnGitHub;

    if (!thread) {
      throw new DeliveryFailed('parent-never-on-github');
    }

    const target = await on(reply.author, routeOfComment(task, parent));
    const posted = await this.sent(delivery, () =>
      this.github.reply({
        ...target,
        thread: thread.id,
        body: reply.sentBody ?? reply.body,
      }),
    );

    await this.saveWithRetry(reply.id, (latest) => latest.postedAs(posted));
  }

  private async postOnFile(
    delivery: LeasedReviewDelivery,
    comment: ReviewComment,
    target: PostingTarget,
  ): Promise<void> {
    if (!comment.sending) {
      return;
    }
    if (comment.state === 'deleted') {
      await this.saveWithRetry(comment.id, (latest) => latest.postedAs(null));
      return;
    }

    const posted = await this.sent(delivery, () =>
      this.github.commentOnFile({
        ...target,
        path: comment.anchor.path.value,
        body: comment.sentBody ?? comment.body,
      }),
    );

    await this.saveWithRetry(comment.id, (latest) => latest.postedAs(posted));
  }

  private async saveWithRetry(
    id: ReviewComment['id'],
    change: (latest: ReviewComment) => ReviewComment,
  ): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      const latest = await this.comments.find(id);

      if (!latest) {
        return;
      }

      try {
        await this.comments.save(change(latest));
        return;
      } catch (error) {
        if (
          !(error instanceof ReviewCommentVersionConflictError) ||
          attempt >= MAX_SAVE_ATTEMPTS
        ) {
          throw new DeliveryFailed('not-recorded');
        }
      }
    }
  }
}
