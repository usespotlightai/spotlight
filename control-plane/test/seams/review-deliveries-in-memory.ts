// The delivery of reviews to GitHub, from Spotlight's queue to GitHub's API, with the queue and the reviews in memory.
import type { PeoplePort } from '@change-review/application/ports/people.port';
import type {
  LeasedReviewDelivery,
  ReviewDeliveriesPort,
} from '@change-review/application/ports/review-deliveries.port';
import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import { DeliverReviews } from '@change-review/application/services/deliver-reviews.service';
import type { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import type { Review } from '@change-review/domain/aggregates/review.aggregate';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import type { ReviewRepository } from '@change-review/domain/repositories/review.repository';
import { ReviewDeliveryId } from '@change-review/domain/value-objects/review-delivery-id.vo';
import { GitHubReviewPosting } from '@change-review/infrastructure/acl/review-posting.adapter';
import type { WorkspaceConnectionsPort } from '@github/application/ports/workspace-connections.port';
import { GitHubPullRequestReviews } from '@github/infrastructure/github/github-pull-request-reviews';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

import { PULL_REQUEST } from './github-reviews-in-memory';

export const TASK = TaskId.of('task_1');
export const WORKSPACE = WorkspaceId.of('workspace_1');

const BEGUN = new Date('2026-12-26T09:00:00.000Z').getTime();

const HOUR_MS = 60 * 60 * 1000;

interface Queued {
  readonly delivery: Omit<
    LeasedReviewDelivery,
    'attempts' | 'leaseUntil' | 'sendingSince'
  > & { readonly kind: 'review'; readonly subject: Review['id'] };
  readonly dueAt: Date;
  readonly attempts: number;
  readonly sendingSince: Date | null;
}

export class ReviewDeliveriesInMemory {
  readonly reviews = new Map<string, Review>();
  readonly comments = new Map<string, ReviewComment>();
  private readonly queue = new Map<string, Queued>();
  private hour = 0;
  private opened = true;
  private readonly service: DeliverReviews;

  readonly clock = {
    now: (): Date => new Date(BEGUN + this.hour * HOUR_MS),
    sleep: async (): Promise<void> => undefined,
  };

  readonly reviewRepository = partial<ReviewRepository>({
    add: async (review) => this.submitted(review),
    save: async (review) => void this.reviews.set(review.id.value, review),
    find: async (id) => this.reviews.get(id.value) ?? null,
  });

  readonly commentRepository = partial<ReviewCommentRepository>({
    save: async (comment) => void this.comments.set(comment.id.value, comment),
    find: async (id) => this.comments.get(id.value) ?? null,
    draftsOn: async () =>
      [...this.comments.values()].filter((each) => each.state === 'draft'),
  });

  // An agent's review goes to the pull request that its task reviews.
  constructor(private readonly reviewsPullRequest = false) {
    this.service = new DeliverReviews(
      this.queued(),
      this.reviewRepository,
      this.commentRepository,
      partial<WorkPort>({ task: async () => this.task }),
      partial<WorkspaceConnectionsPort>({ isConnected: async () => true }),
      partial<PeoplePort>({ find: async () => null }),
      new GitHubReviewPosting(
        new GitHubPullRequestReviews(
          {
            credential: async () => ({
              username: 'x-access-token',
              password: 'app',
            }),
          },
          { tokenFor: async () => 'personal' },
        ),
      ),
      this.clock,
      partial<LoggerPort>({ warn: () => undefined, info: () => undefined }),
      partial<ErrorReportsPort>({ report: () => undefined }),
    );
  }

  get task(): ReviewedTask {
    const pullRequests = this.opened ? [PullRequestUrl.of(PULL_REQUEST)] : [];

    return {
      id: TASK,
      workspaceId: WORKSPACE,
      teamId: null,
      pullRequests,
      openPullRequests: pullRequests,
      reviewedPullRequest: this.reviewsPullRequest
        ? PullRequestUrl.of(PULL_REQUEST)
        : null,
      reviewing: this.reviewsPullRequest,
      currentRunId: null,
      working: false,
    };
  }

  withoutPullRequest(): void {
    this.opened = false;
  }

  opensPullRequest(): void {
    this.opened = true;
  }

  submitted(review: Review): void {
    this.reviews.set(review.id.value, review);
    this.queue.set(review.id.value, {
      delivery: {
        id: ReviewDeliveryId.of(`delivery_${review.id.value}`),
        workspaceId: WORKSPACE,
        taskId: TASK,
        kind: 'review',
        subject: review.id,
      },
      dueAt: this.clock.now(),
      attempts: 0,
      sendingSince: null,
    });
  }

  // An hour later, so that whatever waited for its next attempt is due.
  async deliverDue(): Promise<void> {
    this.hour += 1;
    await this.service.deliverDue();
  }

  private changed(id: string, change: Partial<Queued>): void {
    const queued = this.queue.get(id);

    if (queued) {
      this.queue.set(id, { ...queued, ...change });
    }
  }

  private queued(): ReviewDeliveriesPort {
    const of = (delivery: LeasedReviewDelivery) => delivery.subject.value;

    return {
      enqueue: async () => undefined,
      leaseDue: async (now, leaseUntil) => {
        const due = [...this.queue.values()].find((each) => each.dueAt <= now);

        if (!due) {
          return null;
        }

        this.changed(due.delivery.subject.value, { dueAt: leaseUntil });

        return {
          ...due.delivery,
          attempts: due.attempts,
          sendingSince: due.sendingSince,
          leaseUntil,
        };
      },
      sending: async (delivery, at) => {
        this.changed(of(delivery), { sendingSince: at });

        return true;
      },
      delivered: async (delivery) => void this.queue.delete(of(delivery)),
      retry: async (delivery, retry) =>
        this.changed(of(delivery), {
          dueAt: retry.at,
          sendingSince: null,
          attempts: delivery.attempts + (retry.counted ? 1 : 0),
        }),
      failed: async (delivery) => void this.queue.delete(of(delivery)),
      dropTask: async () => undefined,
    };
  }
}
