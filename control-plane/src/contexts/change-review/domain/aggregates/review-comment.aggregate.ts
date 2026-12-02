import { ReviewCommentDeleted } from '@change-review/domain/events/review-comment-deleted.event';
import { ReviewCommentEdited } from '@change-review/domain/events/review-comment-edited.event';
import { ReviewCommentReplied } from '@change-review/domain/events/review-comment-replied.event';
import { InvalidReviewError } from '@change-review/domain/exceptions/invalid-review.error';
import { NotYourReviewCommentError } from '@change-review/domain/exceptions/not-your-review-comment.error';
import {
  REVIEW_COMMENT_LIFECYCLE,
  type ReviewCommentState,
} from '@change-review/domain/lifecycles/review-comment.lifecycle';
import type { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import type { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import type { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import type { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import type { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MAX_REVIEW_COMMENT = 65_000;

const MAX_PENDING_OWN_EDITS = 5;

export interface OnGitHub {
  readonly id: number;
  readonly url: string;
}

const written = (body: string): string => {
  const trimmed = body.trim();

  if (!trimmed) {
    throw new InvalidReviewError('comment must say something');
  }
  if (trimmed.length > MAX_REVIEW_COMMENT) {
    throw new InvalidReviewError(
      `comment must be at most ${MAX_REVIEW_COMMENT} characters`,
    );
  }

  return trimmed;
};

export class ReviewComment extends EventRecorder {
  private constructor(
    readonly id: ReviewCommentId,
    readonly workspaceId: WorkspaceId,
    readonly taskId: TaskId,
    readonly anchor: ReviewAnchor,
    readonly body: string,
    readonly author: ReviewAuthor,
    readonly replyTo: ReviewCommentId | null,
    readonly reviewId: ReviewId | null,
    readonly state: ReviewCommentState,
    readonly github: OnGitHub | null,
    readonly sentBody: string | null,
    readonly editPending: boolean,
    readonly pendingOwnEdits: readonly string[],
    readonly createdAt: Date,
    readonly editedAt: Date | null,
    readonly failure: DeliveryFailure | null,
    readonly version: number,
  ) {
    super();
  }

  static draft(input: {
    id: ReviewCommentId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    anchor: ReviewAnchor;
    body: string;
    author: ReviewAuthor;
    now: Date;
  }): ReviewComment {
    if (!input.author.inSpotlight) {
      throw new InvalidReviewError(
        'comment must be drafted by a person or an agent',
      );
    }

    return new ReviewComment(
      input.id,
      input.workspaceId,
      input.taskId,
      input.anchor,
      written(input.body),
      input.author,
      null,
      null,
      'draft',
      null,
      null,
      false,
      [],
      input.now,
      null,
      null,
      0,
    );
  }

  static receive(input: {
    id: ReviewCommentId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    anchor: ReviewAnchor;
    body: string;
    author: ReviewAuthor;
    inReplyTo: ReviewComment | null;
    github: OnGitHub;
    at: Date;
  }): ReviewComment {
    if (input.author.inSpotlight) {
      throw new InvalidReviewError(
        'comment from GitHub must have a GitHub author',
      );
    }

    return new ReviewComment(
      input.id,
      input.workspaceId,
      input.taskId,
      input.anchor,
      input.body.trim(),
      input.author,
      input.inReplyTo?.threadRoot ?? null,
      null,
      'posted',
      input.github,
      null,
      false,
      [],
      input.at,
      null,
      null,
      0,
    );
  }

  static rehydrate(input: {
    id: ReviewCommentId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    anchor: ReviewAnchor;
    body: string;
    author: ReviewAuthor;
    replyTo: ReviewCommentId | null;
    reviewId: ReviewId | null;
    state: ReviewCommentState;
    github: OnGitHub | null;
    sentBody: string | null;
    editPending: boolean;
    pendingOwnEdits: readonly string[];
    createdAt: Date;
    editedAt: Date | null;
    failure: DeliveryFailure | null;
    version: number;
  }): ReviewComment {
    if (input.state === 'draft' && input.github) {
      throw new InconsistentStateError(
        'review comment',
        'is a draft that is already on GitHub',
      );
    }
    if (input.state === 'draft' && input.reviewId) {
      throw new InconsistentStateError(
        'review comment',
        'is a draft that a review already contains',
      );
    }
    if (
      input.state !== 'deleted' &&
      (input.state === 'sending') !== (input.sentBody !== null)
    ) {
      throw new InconsistentStateError(
        'review comment',
        'is on its way to GitHub without the body it sends, or sends one while not on its way',
      );
    }
    if (input.editPending && !input.github) {
      throw new InconsistentStateError(
        'review comment',
        'has an edit to send to GitHub but is not on GitHub',
      );
    }
    if ((input.state === 'failed') !== (input.failure !== null)) {
      throw new InconsistentStateError(
        'review comment',
        'failed to reach GitHub without a reason, or has a reason while it did not fail',
      );
    }

    return new ReviewComment(
      input.id,
      input.workspaceId,
      input.taskId,
      input.anchor,
      input.body,
      input.author,
      input.replyTo,
      input.reviewId,
      input.state,
      input.github,
      input.sentBody,
      input.editPending,
      input.pendingOwnEdits,
      input.createdAt,
      input.editedAt,
      input.failure,
      input.version,
    );
  }

  get answerable(): boolean {
    return (
      this.state === 'sending' ||
      (this.state === 'posted' && this.github !== null)
    );
  }

  get threadOnGitHub(): OnGitHub | null {
    return this.state === 'posted' ? this.github : null;
  }

  get pullRequestOnGitHub(): PullRequestUrl | null {
    if (!this.github) {
      return null;
    }

    let at: URL;

    try {
      at = new URL(this.github.url);
    } catch {
      return null;
    }

    if (at.protocol !== 'https:') {
      return null;
    }

    at.hash = '';
    at.search = '';

    const pullRequest = PullRequestUrl.of(at.toString());

    return pullRequest.repository ? pullRequest : null;
  }

  replied(input: {
    id: ReviewCommentId;
    body: string;
    author: ReviewAuthor;
    now: Date;
  }): ReviewComment {
    if (this.state === 'deleted') {
      throw new InvalidReviewError(
        'reply must be to a comment that still exists',
      );
    }
    if (this.state === 'draft') {
      throw new InvalidReviewError('reply must be to a submitted comment');
    }
    if (!this.answerable) {
      throw new InvalidReviewError(
        'reply must be to a comment posted to GitHub',
      );
    }
    if (input.author.kind !== 'person') {
      throw new InvalidReviewError('reply must be written by a person');
    }

    const body = written(input.body);
    const reply = new ReviewComment(
      input.id,
      this.workspaceId,
      this.taskId,
      this.anchor,
      body,
      input.author,
      this.threadRoot,
      null,
      'sending',
      null,
      body,
      false,
      [],
      input.now,
      null,
      null,
      0,
    );

    reply.record(
      new ReviewCommentReplied(reply.id, reply.workspaceId, reply.taskId),
    );

    return reply;
  }

  get threadRoot(): ReviewCommentId {
    return this.replyTo ?? this.id;
  }

  writtenBy(viewer: UserId): boolean {
    return this.author.userId?.equals(viewer) ?? false;
  }

  get deliveredAlone(): boolean {
    return this.author.kind === 'person';
  }

  get sending(): boolean {
    return this.sentBody !== null;
  }

  isOwnPostedCopy(anchor: ReviewAnchor, body: string): boolean {
    return (
      this.sentBody !== null &&
      this.anchor.samePlaceAs(anchor) &&
      body.includes(this.sentBody)
    );
  }

  belongsTo(reviewId: ReviewId): boolean {
    return this.reviewId?.equals(reviewId) ?? false;
  }

  submittedIn(reviewId: ReviewId): ReviewComment {
    const refused = () =>
      new InvalidReviewError('can only submit draft comments');
    const state = REVIEW_COMMENT_LIFECYCLE.next('submit', this.state, refused);

    if (this.reviewId) {
      throw refused();
    }

    return this.with({ state, reviewId, sentBody: this.body });
  }

  postedAs(github: OnGitHub | null): ReviewComment {
    if (this.sentBody === null) {
      return this;
    }

    const deleted = REVIEW_COMMENT_LIFECYCLE.isTerminal(this.state);
    const edited = github !== null && !deleted && this.body !== this.sentBody;
    const posted = this.with({
      state: deleted
        ? this.state
        : REVIEW_COMMENT_LIFECYCLE.next('post', this.state),
      github,
      sentBody: null,
      editPending: edited,
    });

    if (github && deleted) {
      posted.record(
        new ReviewCommentDeleted(this.id, this.workspaceId, this.taskId, true),
      );
    } else if (edited) {
      posted.record(
        new ReviewCommentEdited(this.id, this.workspaceId, this.taskId, true),
      );
    }

    return posted;
  }

  edited(body: string, by: UserId, now: Date): ReviewComment {
    this.assertWrittenBy(by);

    if (REVIEW_COMMENT_LIFECYCLE.isTerminal(this.state)) {
      throw new InvalidReviewError(
        'comment that was deleted cannot be changed',
      );
    }

    const edited = this.with({
      body: written(body),
      editedAt: now,
      editPending: this.editPending || this.github !== null,
    });

    edited.record(
      new ReviewCommentEdited(
        this.id,
        this.workspaceId,
        this.taskId,
        this.github !== null,
      ),
    );

    return edited;
  }

  deleted(by: UserId): ReviewComment {
    this.assertWrittenBy(by);

    if (!REVIEW_COMMENT_LIFECYCLE.can('delete', this.state)) {
      return this;
    }

    const deleted = this.with({
      state: REVIEW_COMMENT_LIFECYCLE.next('delete', this.state),
    });

    deleted.record(
      new ReviewCommentDeleted(
        this.id,
        this.workspaceId,
        this.taskId,
        this.github !== null,
      ),
    );

    return deleted;
  }

  notPosted(failure: DeliveryFailure): ReviewComment {
    if (this.sentBody === null) {
      return this;
    }
    if (REVIEW_COMMENT_LIFECYCLE.isTerminal(this.state)) {
      return this.with({ sentBody: null });
    }

    return this.reviewId
      ? this.returnedToDraft()
      : this.with({
          state: REVIEW_COMMENT_LIFECYCLE.next('fail', this.state),
          sentBody: null,
          failure,
        });
  }

  returnedToDraftFrom(reviewId: ReviewId): ReviewComment {
    if (this.sentBody === null || !this.belongsTo(reviewId)) {
      return this;
    }
    if (REVIEW_COMMENT_LIFECYCLE.isTerminal(this.state)) {
      return this.with({ sentBody: null });
    }

    return this.returnedToDraft();
  }

  editSent(body: string): ReviewComment {
    return this.with({
      editPending: this.editPending && this.body !== body,
      pendingOwnEdits: [
        ...this.pendingOwnEdits.filter((each) => each !== body),
        body,
      ].slice(-MAX_PENDING_OWN_EDITS),
    });
  }

  editNotSent(): ReviewComment {
    return this.editPending ? this.with({ editPending: false }) : this;
  }

  editedOnGitHub(body: string, at: Date): ReviewComment {
    const edited = body.trim();

    if (REVIEW_COMMENT_LIFECYCLE.isTerminal(this.state)) {
      return this;
    }
    if (this.pendingOwnEdits.includes(edited)) {
      return this.with({
        pendingOwnEdits: this.pendingOwnEdits.filter((each) => each !== edited),
      });
    }

    return this.editPending || edited === this.body
      ? this
      : this.with({ body: edited, editedAt: at });
  }

  deletedOnGitHub(): ReviewComment {
    if (!REVIEW_COMMENT_LIFECYCLE.can('delete', this.state)) {
      return this;
    }

    return this.with({
      state: REVIEW_COMMENT_LIFECYCLE.next('delete', this.state),
      sentBody: null,
      editPending: false,
      pendingOwnEdits: [],
    });
  }

  private returnedToDraft(): ReviewComment {
    return this.with({
      state: REVIEW_COMMENT_LIFECYCLE.next('returnToDraft', this.state),
      reviewId: null,
      sentBody: null,
    });
  }

  private assertWrittenBy(by: UserId): void {
    if (!this.writtenBy(by)) {
      throw new NotYourReviewCommentError();
    }
  }

  private with(change: {
    body?: string;
    state?: ReviewCommentState;
    reviewId?: ReviewId | null;
    github?: OnGitHub | null;
    sentBody?: string | null;
    editPending?: boolean;
    pendingOwnEdits?: readonly string[];
    editedAt?: Date;
    failure?: DeliveryFailure | null;
  }): ReviewComment {
    const state = change.state ?? this.state;
    const next = new ReviewComment(
      this.id,
      this.workspaceId,
      this.taskId,
      this.anchor,
      change.body ?? this.body,
      this.author,
      this.replyTo,
      change.reviewId === undefined ? this.reviewId : change.reviewId,
      state,
      change.github === undefined ? this.github : change.github,
      change.sentBody === undefined ? this.sentBody : change.sentBody,
      change.editPending ?? this.editPending,
      change.pendingOwnEdits ?? this.pendingOwnEdits,
      this.createdAt,
      change.editedAt ?? this.editedAt,
      change.failure !== undefined
        ? change.failure
        : state === 'failed'
          ? this.failure
          : null,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
