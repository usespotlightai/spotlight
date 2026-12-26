import { ReviewCommentDeleted } from '@change-review/domain/events/review-comment-deleted.event';
import { ReviewCommentEdited } from '@change-review/domain/events/review-comment-edited.event';
import { ReviewCommentKnownOnGitHub } from '@change-review/domain/events/review-comment-known-on-github.event';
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
import { itemAt } from '@shared-kernel/domain/item-at';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MAX_REVIEW_COMMENT = 65_000;

const MAX_PENDING_OWN_EDITS = 5;

// Stands last among the pending edits for words that GitHub never took. No comment can say it, as each is trimmed, so it is never taken for an edit on GitHub.
const NEVER_SENT = ' ';

const sentOnly = (edits: readonly string[]): readonly string[] =>
  edits.filter((each) => each !== NEVER_SENT);

// What happened on GitHub to a comment there.
export type GitHubAction = 'created' | 'edited' | 'deleted';

export interface OnGitHub {
  readonly id: number;
  readonly url: string;
}

export interface GitHubCopy {
  readonly at: OnGitHub;
  readonly editPending: boolean;
}

interface Delivered {
  readonly reviewId: ReviewId | null;
  readonly github: GitHubCopy | null;
}

export type ReviewCommentStage = StateOf<
  ReviewCommentState,
  {
    draft: object;
    sending: { sentBody: string; reviewId: ReviewId | null };
    posted: Delivered;
    failed: { failure: DeliveryFailure };
    deleted: { reviewId: ReviewId | null } & (
      | { sentBody: string; github: null }
      | { sentBody: null; github: GitHubCopy | null }
    );
  }
>;

const copyOf = (github: OnGitHub | null, editPending = false) =>
  github ? { at: github, editPending } : null;

const withEditPending = (
  github: GitHubCopy | null,
  editPending: boolean,
): GitHubCopy | null => github && { at: github.at, editPending };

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
    readonly stage: ReviewCommentStage,
    readonly pendingOwnEdits: readonly string[],
    readonly createdAt: Date,
    readonly editedAt: Date | null,
    // When GitHub last changed it, as far as Spotlight heard.
    readonly changedOnGitHubAt: Date | null,
    // The comment on GitHub it answers, while Spotlight has not heard of that one.
    readonly answersOnGitHub: number | null,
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
      { kind: 'draft' },
      [],
      input.now,
      null,
      null,
      null,
      0,
    );
  }

  // Its creation may still be to come, so one first heard of by its edit or its deletion starts edited or deleted.
  static receive(input: {
    id: ReviewCommentId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    anchor: ReviewAnchor;
    body: string;
    author: ReviewAuthor;
    inReplyTo: ReviewComment | null;
    answersOnGitHub?: number | null;
    github: OnGitHub;
    at: Date;
    heardBy?: { readonly action: GitHubAction; readonly at: Date };
    changedOnGitHubAt?: Date | null;
  }): ReviewComment {
    if (input.author.inSpotlight) {
      throw new InvalidReviewError(
        'comment from GitHub must have a GitHub author',
      );
    }

    const received = new ReviewComment(
      input.id,
      input.workspaceId,
      input.taskId,
      input.anchor,
      input.body.trim(),
      input.author,
      input.inReplyTo?.threadRoot ?? null,
      { kind: 'posted', reviewId: null, github: copyOf(input.github) },
      [],
      input.at,
      input.heardBy?.action === 'edited' ? input.heardBy.at : null,
      input.changedOnGitHubAt ?? null,
      input.inReplyTo ? null : (input.answersOnGitHub ?? null),
      0,
    );

    received.recordKnownOnGitHub();

    return input.heardBy?.action === 'deleted'
      ? received.deletedOnGitHub()
      : received;
  }

  static rehydrate(input: {
    id: ReviewCommentId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    anchor: ReviewAnchor;
    body: string;
    author: ReviewAuthor;
    replyTo: ReviewCommentId | null;
    stage: ReviewCommentStage;
    pendingOwnEdits: readonly string[];
    createdAt: Date;
    editedAt: Date | null;
    changedOnGitHubAt: Date | null;
    answersOnGitHub: number | null;
    version: number;
  }): ReviewComment {
    if (input.replyTo !== null && input.answersOnGitHub !== null) {
      throw new InconsistentStateError(
        'review comment',
        'is in a thread and still waits for the comment it answers',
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
      input.stage,
      input.pendingOwnEdits,
      input.createdAt,
      input.editedAt,
      input.changedOnGitHubAt,
      input.answersOnGitHub,
      input.version,
    );
  }

  private static reply(
    to: ReviewComment,
    input: {
      id: ReviewCommentId;
      body: string;
      author: ReviewAuthor;
      now: Date;
    },
  ): ReviewComment {
    const body = written(input.body);

    return new ReviewComment(
      input.id,
      to.workspaceId,
      to.taskId,
      to.anchor,
      body,
      input.author,
      to.threadRoot,
      { kind: 'sending', sentBody: body, reviewId: null },
      [],
      input.now,
      null,
      null,
      null,
      0,
    );
  }

  get state(): ReviewCommentState {
    return this.stage.kind;
  }

  get reviewId(): ReviewId | null {
    return this.stage.kind === 'draft' || this.stage.kind === 'failed'
      ? null
      : this.stage.reviewId;
  }

  get sentBody(): string | null {
    return this.stage.kind === 'sending' || this.stage.kind === 'deleted'
      ? this.stage.sentBody
      : null;
  }

  get github(): OnGitHub | null {
    return this.copy?.at ?? null;
  }

  get editPending(): boolean {
    return this.copy?.editPending ?? false;
  }

  get failure(): DeliveryFailure | null {
    return this.stage.kind === 'failed' ? this.stage.failure : null;
  }

  get answerable(): boolean {
    return (
      this.stage.kind === 'sending' ||
      (this.stage.kind === 'posted' && this.stage.github !== null)
    );
  }

  get threadOnGitHub(): OnGitHub | null {
    return this.stage.kind === 'posted' ? this.github : null;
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

    const reply = ReviewComment.reply(this, input);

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

  // Whether what GitHub tells of is the copy of this comment that Spotlight posted. An edited copy no longer says what Spotlight sent, so its place alone has to do.
  isCopiedBy(told: {
    action: GitHubAction;
    anchor: ReviewAnchor;
    body: string;
    answers: boolean;
  }): boolean {
    return told.action === 'created'
      ? this.isOwnPostedCopy(told.anchor, told.body)
      : this.mayBeCopiedAt(told.anchor, told.answers);
  }

  private isOwnPostedCopy(anchor: ReviewAnchor, body: string): boolean {
    return (
      this.sentBody !== null &&
      this.anchor.samePlaceAs(anchor) &&
      body.includes(this.sentBody)
    );
  }

  // Whether a comment or an answer on GitHub at this place may be the copy of this one: Spotlight posted or is posting it, and does not know its number there.
  private mayBeCopiedAt(anchor: ReviewAnchor, answers: boolean): boolean {
    // GitHub keeps what a posted review says of a whole file in the review itself.
    const inReviewItself =
      this.state === 'posted' &&
      this.reviewId !== null &&
      this.anchor.wholeFile;

    return (
      this.author.inSpotlight &&
      (this.sending || this.state === 'posted') &&
      !inReviewItself &&
      this.github === null &&
      (this.replyTo !== null) === answers &&
      this.anchor.samePlaceAs(anchor)
    );
  }

  // Whether it answered that comment on GitHub before Spotlight knew that one there.
  awaits(answered: ReviewComment): boolean {
    return (
      this.answersOnGitHub !== null &&
      this.answersOnGitHub === answered.github?.id &&
      this.taskId.equals(answered.taskId) &&
      !answered.threadRoot.equals(this.id)
    );
  }

  // Now that Spotlight knows the comment it answers.
  threadedUnder(answered: ReviewComment): ReviewComment {
    if (!this.awaits(answered)) {
      throw new InvalidReviewError(
        'comment can only join the thread of the comment it answers',
      );
    }

    return this.with({
      replyTo: answered.threadRoot,
      answersOnGitHub: null,
    });
  }

  // An answer to a comment that has joined a thread since is in that thread too.
  movedWith(answered: ReviewComment): ReviewComment {
    if (!this.replyTo?.equals(answered.id)) {
      throw new InvalidReviewError(
        'comment can only move with the comment it answers',
      );
    }

    return this.with({ replyTo: answered.threadRoot });
  }

  belongsTo(reviewId: ReviewId): boolean {
    return this.reviewId?.equals(reviewId) ?? false;
  }

  submittedIn(reviewId: ReviewId): ReviewComment {
    return this.with({
      stage: {
        kind: REVIEW_COMMENT_LIFECYCLE.next(
          'submit',
          this.state,
          () => new InvalidReviewError('can only submit draft comments'),
        ),
        sentBody: this.body,
        reviewId,
      },
    });
  }

  postedAs(github: OnGitHub | null): ReviewComment {
    const { stage } = this;

    if (stage.kind === 'deleted') {
      if (stage.sentBody === null) {
        return this;
      }

      const posted = this.with({
        stage: { ...stage, github: copyOf(github), sentBody: null },
      });

      if (github) {
        posted.recordKnownOnGitHub();
        posted.record(
          new ReviewCommentDeleted(
            this.id,
            this.workspaceId,
            this.taskId,
            true,
          ),
        );
      }

      return posted;
    }

    if (stage.kind !== 'sending') {
      return this;
    }

    const edited = github !== null && this.body !== stage.sentBody;
    const posted = this.with({
      stage: {
        kind: REVIEW_COMMENT_LIFECYCLE.next('post', stage.kind),
        reviewId: stage.reviewId,
        github: copyOf(github, edited),
      },
    });

    if (github) {
      posted.recordKnownOnGitHub();
    }
    if (edited) {
      posted.record(
        new ReviewCommentEdited(this.id, this.workspaceId, this.taskId, true),
      );
    }

    return posted;
  }

  edited(body: string, by: UserId, now: Date): ReviewComment {
    this.assertWrittenBy(by);

    const { stage } = this;

    if (stage.kind === 'deleted') {
      throw new InvalidReviewError(
        'comment that was deleted cannot be changed',
      );
    }

    const edited = this.with({
      body: written(body),
      editedAt: now,
      stage:
        stage.kind === 'posted'
          ? { ...stage, github: withEditPending(stage.github, true) }
          : stage,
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

    const { stage } = this;

    if (stage.kind === 'deleted') {
      return this;
    }

    const kind = REVIEW_COMMENT_LIFECYCLE.next('delete', stage.kind);
    const deleted = this.with({
      stage:
        stage.kind === 'sending'
          ? {
              kind,
              reviewId: stage.reviewId,
              sentBody: stage.sentBody,
              github: null,
            }
          : {
              kind,
              reviewId: this.reviewId,
              sentBody: null,
              github: this.copy,
            },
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
    const { stage } = this;

    if (stage.kind === 'deleted') {
      return this.stoppedSending(stage);
    }
    if (stage.kind !== 'sending') {
      return this;
    }

    return stage.reviewId
      ? this.returnedToDraft(stage.kind)
      : this.with({
          stage: {
            kind: REVIEW_COMMENT_LIFECYCLE.next('fail', stage.kind),
            failure,
          },
        });
  }

  returnedToDraftFrom(reviewId: ReviewId): ReviewComment {
    const { stage } = this;

    if (!this.belongsTo(reviewId)) {
      return this;
    }
    if (stage.kind === 'deleted') {
      return this.stoppedSending(stage);
    }

    return stage.kind === 'sending' ? this.returnedToDraft(stage.kind) : this;
  }

  editSent(body: string): ReviewComment {
    return this.with({
      stage: this.withCopyEditPending(this.editPending && this.body !== body),
      pendingOwnEdits: [
        ...sentOnly(this.pendingOwnEdits).filter((each) => each !== body),
        body,
      ].slice(-MAX_PENDING_OWN_EDITS),
    });
  }

  // The words stay here, also when Spotlight hears later that the ones it sent before them arrived.
  editNotSent(): ReviewComment {
    return this.editPending
      ? this.with({
          stage: this.withCopyEditPending(false),
          pendingOwnEdits: [
            ...sentOnly(this.pendingOwnEdits),
            NEVER_SENT,
          ].slice(-MAX_PENDING_OWN_EDITS),
        })
      : this;
  }

  // Spotlight can hear of edits in any order: one GitHub made before the last it heard of is over.
  editedOnGitHub(
    body: string,
    at: Date,
    changedOnGitHubAt: Date | null = null,
  ): ReviewComment {
    const edited = body.trim();

    if (this.stage.kind === 'deleted') {
      return this;
    }

    const stale =
      changedOnGitHubAt !== null &&
      this.changedOnGitHubAt !== null &&
      changedOnGitHubAt.getTime() < this.changedOnGitHubAt.getTime();
    const heard = stale
      ? this.changedOnGitHubAt
      : (changedOnGitHubAt ?? this.changedOnGitHubAt);

    if (this.pendingOwnEdits.includes(edited)) {
      const cameBack = this.with({
        pendingOwnEdits: this.pendingOwnEdits.filter((each) => each !== edited),
        changedOnGitHubAt: heard,
      });

      return edited !== this.body && this.hasLastSaid(edited, changedOnGitHubAt)
        ? cameBack.with({ body: edited, editedAt: at })
        : cameBack;
    }
    if (stale) {
      return this;
    }
    if (
      this.editPending ||
      (edited === this.body && !this.pendingOwnEdits.includes(NEVER_SENT))
    ) {
      return heard?.getTime() === this.changedOnGitHubAt?.getTime()
        ? this
        : this.with({ changedOnGitHubAt: heard });
    }

    return this.with({
      ...(edited === this.body ? {} : { body: edited, editedAt: at }),
      changedOnGitHubAt: heard,
      pendingOwnEdits: sentOnly(this.pendingOwnEdits),
    });
  }

  // Whether these words, which Spotlight sent last, are the newest on GitHub: they replaced what someone wrote there, heard of only after they were sent.
  private hasLastSaid(body: string, changedOnGitHubAt: Date | null): boolean {
    return (
      !this.editPending &&
      itemAt(this.pendingOwnEdits, this.pendingOwnEdits.length - 1) === body &&
      changedOnGitHubAt !== null &&
      this.changedOnGitHubAt !== null &&
      changedOnGitHubAt.getTime() > this.changedOnGitHubAt.getTime()
    );
  }

  deletedOnGitHub(): ReviewComment {
    const { stage } = this;

    if (stage.kind === 'deleted') {
      return this;
    }

    return this.with({
      stage: {
        kind: REVIEW_COMMENT_LIFECYCLE.next('delete', stage.kind),
        reviewId: this.reviewId,
        github: withEditPending(this.copy, false),
        sentBody: null,
      },
      pendingOwnEdits: [],
    });
  }

  private recordKnownOnGitHub(): void {
    this.record(
      new ReviewCommentKnownOnGitHub(this.id, this.workspaceId, this.taskId),
    );
  }

  private get copy(): GitHubCopy | null {
    return this.stage.kind === 'posted' || this.stage.kind === 'deleted'
      ? this.stage.github
      : null;
  }

  private withCopyEditPending(editPending: boolean): ReviewCommentStage {
    const { stage } = this;

    if (stage.kind === 'posted') {
      return { ...stage, github: withEditPending(stage.github, editPending) };
    }

    return stage.kind === 'deleted' && stage.github !== null
      ? { ...stage, github: { at: stage.github.at, editPending } }
      : stage;
  }

  private stoppedSending(
    stage: Extract<ReviewCommentStage, { kind: 'deleted' }>,
  ): ReviewComment {
    return stage.sentBody === null
      ? this
      : this.with({ stage: { ...stage, sentBody: null } });
  }

  private returnedToDraft(from: 'sending'): ReviewComment {
    return this.with({
      stage: { kind: REVIEW_COMMENT_LIFECYCLE.next('returnToDraft', from) },
    });
  }

  private assertWrittenBy(by: UserId): void {
    if (!this.writtenBy(by)) {
      throw new NotYourReviewCommentError();
    }
  }

  private with(change: {
    body?: string;
    stage?: ReviewCommentStage;
    pendingOwnEdits?: readonly string[];
    editedAt?: Date;
    replyTo?: ReviewCommentId;
    changedOnGitHubAt?: Date | null;
    answersOnGitHub?: null;
  }): ReviewComment {
    const next = new ReviewComment(
      this.id,
      this.workspaceId,
      this.taskId,
      this.anchor,
      change.body ?? this.body,
      this.author,
      change.replyTo ?? this.replyTo,
      change.stage ?? this.stage,
      change.pendingOwnEdits ?? this.pendingOwnEdits,
      this.createdAt,
      change.editedAt ?? this.editedAt,
      change.changedOnGitHubAt === undefined
        ? this.changedOnGitHubAt
        : change.changedOnGitHubAt,
      change.answersOnGitHub === undefined ? this.answersOnGitHub : null,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
