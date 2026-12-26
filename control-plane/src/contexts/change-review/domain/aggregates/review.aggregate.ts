import type {
  OnGitHub,
  ReviewComment,
} from '@change-review/domain/aggregates/review-comment.aggregate';
import { IncludedCommentPosted } from '@change-review/domain/events/included-comment-posted.event';
import { IncludedCommentReturned } from '@change-review/domain/events/included-comment-returned.event';
import { ReviewPosted } from '@change-review/domain/events/review-posted.event';
import { ReviewSubmitted } from '@change-review/domain/events/review-submitted.event';
import { InvalidReviewError } from '@change-review/domain/exceptions/invalid-review.error';
import {
  REVIEW_LIFECYCLE,
  type ReviewState,
} from '@change-review/domain/lifecycles/review.lifecycle';
import { isOneOf } from '@change-review/domain/services/one-of';
import {
  reviewOn,
  type ReviewOnCommit,
} from '@change-review/domain/services/review-coverage';
import type { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import type { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import type { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import type { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import type { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import type { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ReviewPostingPlan {
  readonly onLines: readonly ReviewComment[];
  readonly onFiles: readonly ReviewComment[];
  readonly deleted: readonly ReviewComment[];
  readonly empty: boolean;
}

export const REVIEW_VERDICTS = [
  'comment',
  'approve',
  'request-changes',
] as const;

export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];

export const isListedReview = (state: ReviewState): boolean =>
  state !== 'discarded';

const hasContent = (verdict: ReviewVerdict, body: string, comments: number) =>
  verdict === 'approve' || body.length > 0 || comments > 0;

export type ReviewStage = StateOf<
  ReviewState,
  {
    submitted: object;
    posted: {
      githubId: number;
      verdictOnGitHub: ReviewVerdict;
      postedAt: Date;
    };
    failed: { failure: DeliveryFailure };
    discarded: object;
  }
>;

export interface SubmittedReview {
  readonly review: Review;
  readonly claimed: readonly ReviewComment[];
}

export class Review extends EventRecorder {
  private constructor(
    readonly id: ReviewId,
    readonly workspaceId: WorkspaceId,
    readonly taskId: TaskId,
    readonly repository: RepositoryName | null,
    readonly author: ReviewAuthor,
    readonly verdict: ReviewVerdict,
    readonly body: string,
    /** The commit it covers; none where Spotlight does not know which. */
    readonly reviewedCommit: CommitSha | null,
    readonly comments: readonly ReviewCommentId[],
    readonly stage: ReviewStage,
    readonly submittedAt: Date,
    readonly version: number,
  ) {
    super();
  }

  static takesOnGitHub(
    verdict: ReviewVerdict,
    onGitHub: ReviewVerdict,
  ): boolean {
    return onGitHub === verdict || onGitHub === 'comment';
  }

  static submit(input: {
    id: ReviewId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    repository: RepositoryName | null;
    author: ReviewAuthor;
    verdict: string;
    body: string;
    reviewedCommit: CommitSha | null;
    drafts: readonly ReviewComment[];
    now: Date;
  }): SubmittedReview {
    if (!input.author.inSpotlight) {
      throw new InvalidReviewError('must be submitted by a person or an agent');
    }

    if (!isOneOf(REVIEW_VERDICTS, input.verdict)) {
      throw new InvalidReviewError(
        'verdict must be comment, approve or request changes',
      );
    }

    const verdict = input.verdict;
    const body = input.body.trim();

    const drafts = input.drafts.filter(
      (draft) =>
        draft.state === 'draft' &&
        draft.reviewId === null &&
        input.author.isSameAs(draft.author) &&
        draft.taskId.equals(input.taskId) &&
        draft.anchor.isIn(input.repository),
    );

    if (!hasContent(verdict, body, drafts.length)) {
      throw new InvalidReviewError(
        verdict === 'request-changes'
          ? 'that requests changes must say which'
          : 'must say something',
      );
    }

    const review = new Review(
      input.id,
      input.workspaceId,
      input.taskId,
      input.repository,
      input.author,
      verdict,
      body,
      input.reviewedCommit,
      drafts.map((draft) => draft.id),
      { kind: 'submitted' },
      input.now,
      0,
    );

    review.record(
      new ReviewSubmitted(
        review.id,
        review.workspaceId,
        review.taskId,
        review.comments,
      ),
    );

    return {
      review,
      claimed: drafts.map((draft) => draft.submittedIn(review.id)),
    };
  }

  static rehydrate(input: {
    id: ReviewId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    repository: RepositoryName | null;
    author: ReviewAuthor;
    verdict: ReviewVerdict;
    body: string;
    reviewedCommit: CommitSha | null;
    comments: readonly ReviewCommentId[];
    stage: ReviewStage;
    submittedAt: Date;
    version: number;
  }): Review {
    if (!input.author.inSpotlight) {
      throw new InconsistentStateError(
        'review',
        'was submitted by nobody in Spotlight',
      );
    }

    return new Review(
      input.id,
      input.workspaceId,
      input.taskId,
      input.repository,
      input.author,
      input.verdict,
      input.body,
      input.reviewedCommit,
      input.comments,
      input.stage,
      input.submittedAt,
      input.version,
    );
  }

  get state(): ReviewState {
    return this.stage.kind;
  }

  get githubId(): number | null {
    return this.stage.kind === 'posted' ? this.stage.githubId : null;
  }

  get verdictOnGitHub(): ReviewVerdict | null {
    return this.stage.kind === 'posted' ? this.stage.verdictOnGitHub : null;
  }

  get postedAt(): Date | null {
    return this.stage.kind === 'posted' ? this.stage.postedAt : null;
  }

  get failure(): DeliveryFailure | null {
    return this.stage.kind === 'failed' ? this.stage.failure : null;
  }

  postingPlan(comments: readonly (ReviewComment | null)[]): ReviewPostingPlan {
    const own = comments.flatMap((comment) =>
      comment?.sending && comment.belongsTo(this.id) ? [comment] : [],
    );
    const sent = own.filter((comment) => comment.state === 'sending');

    return {
      onLines: sent.filter((comment) => !comment.anchor.wholeFile),
      onFiles: sent.filter((comment) => comment.anchor.wholeFile),
      deleted: own.filter((comment) => comment.state === 'deleted'),
      empty: !hasContent(this.verdict, this.body, sent.length),
    };
  }

  postingOn(head: CommitSha): ReviewOnCommit {
    return reviewOn(head, {
      verdict: this.verdict,
      body: this.body,
      commit: this.reviewedCommit,
    });
  }

  get postedAsComment(): boolean {
    return this.verdictOnGitHub === 'comment' && this.verdict !== 'comment';
  }

  postedAs(input: {
    githubId: number;
    verdictOnGitHub: ReviewVerdict;
    comments: readonly (ReviewComment | null)[];
    onLinesOnGitHub: readonly (OnGitHub | null)[];
    now: Date;
  }): Review {
    const kind = REVIEW_LIFECYCLE.next(
      'post',
      this.state,
      () => new InvalidReviewError('is already posted to GitHub'),
    );

    if (!Review.takesOnGitHub(this.verdict, input.verdictOnGitHub)) {
      throw new InvalidReviewError(
        `was posted to GitHub as ${input.verdictOnGitHub}, which is neither its verdict nor a comment`,
      );
    }

    const plan = this.postingPlan(input.comments);
    const posted = this.with({
      kind,
      githubId: input.githubId,
      verdictOnGitHub: input.verdictOnGitHub,
      postedAt: input.now,
    });

    posted.record(new ReviewPosted(this.id, this.workspaceId, this.taskId));
    plan.onLines.forEach((comment, position) => {
      posted.record(
        new IncludedCommentPosted(
          this.id,
          comment.id,
          input.onLinesOnGitHub[position] ?? null,
        ),
      );
    });
    for (const comment of [...plan.onFiles, ...plan.deleted]) {
      posted.record(new IncludedCommentPosted(this.id, comment.id, null));
    }

    return posted;
  }

  discard(comments: readonly (ReviewComment | null)[]): Review {
    const kind = REVIEW_LIFECYCLE.next(
      'discard',
      this.state,
      () => new InvalidReviewError('cannot be discarded after it is posted'),
    );

    if (!this.postingPlan(comments).empty) {
      throw new InvalidReviewError('can only be discarded when it is empty');
    }

    const discarded = this.with({ kind });

    discarded.returnCommentsToDraft();

    return discarded;
  }

  failedToPost(failure: DeliveryFailure): Review {
    if (!REVIEW_LIFECYCLE.can('fail', this.state)) {
      return this;
    }

    const failed = this.with({
      kind: REVIEW_LIFECYCLE.next('fail', this.state),
      failure,
    });

    failed.returnCommentsToDraft();

    return failed;
  }

  private returnCommentsToDraft(): void {
    for (const commentId of this.comments) {
      this.record(new IncludedCommentReturned(this.id, commentId));
    }
  }

  private with(stage: ReviewStage): Review {
    const next = new Review(
      this.id,
      this.workspaceId,
      this.taskId,
      this.repository,
      this.author,
      this.verdict,
      this.body,
      this.reviewedCommit,
      this.comments,
      stage,
      this.submittedAt,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
