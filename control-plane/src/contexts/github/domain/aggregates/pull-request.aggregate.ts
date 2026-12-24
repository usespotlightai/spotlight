import { ChecksRerunRefused } from '@github/domain/events/checks-rerun-refused.event';
import { PullRequestClosed } from '@github/domain/events/pull-request-closed.event';
import { PullRequestConflicted } from '@github/domain/events/pull-request-conflicted.event';
import { PullRequestPurged } from '@github/domain/events/pull-request-purged.event';
import { PullRequestPushed } from '@github/domain/events/pull-request-pushed.event';
import { PullRequestReopened } from '@github/domain/events/pull-request-reopened.event';
import { PullRequestRevertMerged } from '@github/domain/events/pull-request-revert-merged.event';
import { PullRequestReviewDismissed } from '@github/domain/events/pull-request-review-dismissed.event';
import {
  type ReviewSaid,
  PullRequestReviewSubmitted,
} from '@github/domain/events/pull-request-review-submitted.event';
import {
  PullRequestUpdated,
  type UpdatedPullRequest,
} from '@github/domain/events/pull-request-updated.event';
import {
  type CommentAction,
  type CommentPlace,
  ReviewCommentReceived,
} from '@github/domain/events/review-comment-received.event';
import {
  PULL_REQUEST_LIFECYCLE,
  type PullRequestEvent,
} from '@github/domain/lifecycles/pull-request.lifecycle';
import { pastRetention } from '@github/domain/services/pull-request-retention';
import {
  type RevertTarget,
  revertReasonOf,
  revertTargetOf,
  sameRevertTarget,
} from '@github/domain/services/revert-convention';
import { BotComment } from '@github/domain/value-objects/bot-comment.vo';
import { DraftPeriod } from '@github/domain/value-objects/draft-period.vo';
import { MergeabilityDue } from '@github/domain/value-objects/mergeability-due.vo';
import type { MergeabilityRead } from '@github/domain/value-objects/mergeability-read.vo';
import {
  type CheckSuiteReport,
  PullRequestChecks,
  type SuiteRerun,
} from '@github/domain/value-objects/pull-request-checks.vo';
import {
  type PullRequestMerge,
  mergeOf,
} from '@github/domain/value-objects/pull-request-merge.vo';
import type { PullRequestReview } from '@github/domain/value-objects/pull-request-review.vo';
import type { PullRequestState } from '@github/domain/value-objects/pull-request-state.vo';
import type { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ENTERED_BY: Readonly<Record<PullRequestState, PullRequestEvent>> = {
  open: 'reopen',
  merged: 'merge',
  closed: 'close',
};

export type PullRequestStage = StateOf<
  PullRequestState,
  {
    open: object;
    merged: { closedAt: Date | null };
    closed: { closedAt: Date | null };
  }
>;

const closedAtOf = (stage: PullRequestStage): Date | null =>
  stage.kind === 'open' ? null : stage.closedAt;

export interface PullRequestSize {
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
}

export interface PullRequestSnapshot {
  readonly url: PullRequestUrl;
  readonly repository: Repository;
  readonly number: number;
  readonly title: string;
  readonly body: string | null;
  readonly author: string | null;
  readonly authorIsBot: boolean;
  readonly branch: string | null;
  // The branch it merges into.
  readonly base: string | null;
  readonly size: PullRequestSize | null;
  readonly openedAt: Date;
  readonly draft: boolean;
  readonly markedReadyAt: Date | null;
  readonly markedDraftAt: Date | null;
  readonly state: PullRequestState;
  readonly closedAt: Date | null;
  readonly updatedAt: Date | null;
  readonly gitHubId: number | null;
  // GitHub's merge commit, which proves a merge.
  readonly mergeCommit: string | null;
}

type LineCommentDetails = {
  readonly url: string;
  readonly path: string;
  readonly body: string;
  readonly outside: boolean;
  readonly writtenAt: Date | null;
  readonly updatedAt: Date | null;
  readonly commitId: string | null;
} & CommentPlace;

export interface PullRequestComment {
  readonly id: number;
  readonly on: 'line' | 'conversation';
  readonly action: CommentAction;
  readonly login: string | null;
  readonly inReplyToId: number | null;
  readonly byBot: boolean;
  readonly details: LineCommentDetails | null;
}

export interface PullRequestClosing {
  readonly repository: Repository;
  readonly gitHubId: number | null;
  readonly merge: PullRequestMerge | null;
  readonly closedAt: Date | null;
}

// The close GitHub reports in a snapshot: none while open, and 'unproven' for a merge it does not name the commit of yet, which the next read gives.
export const closingOf = (
  snapshot: PullRequestSnapshot,
): PullRequestClosing | null | 'unproven' => {
  if (snapshot.state === 'open') {
    return null;
  }

  const merge = mergeOf(snapshot.state === 'merged', snapshot.mergeCommit);

  if (merge.outcome === 'unproven') {
    return 'unproven';
  }

  return {
    repository: snapshot.repository,
    gitHubId: snapshot.gitHubId,
    merge: merge.outcome === 'merged' ? merge.merge : null,
    closedAt: snapshot.closedAt,
  };
};

export interface PullRequestReopening {
  readonly repository: Repository;
  readonly gitHubId: number | null;
  readonly reopenedAt: Date | null;
}

export interface PullRequestPushing {
  readonly repository: Repository;
  readonly head: string;
  readonly baseTip: string;
  readonly pushedBy: string | null;
  readonly byBot: boolean;
  readonly pushedAt: Date;
}

interface Props {
  readonly title: string;
  readonly author: string | null;
  readonly authorIsBot: boolean;
  readonly branch: string | null;
  readonly size: PullRequestSize | null;
  readonly openedAt: Date;
  readonly draft: boolean;
  readonly readyForReviewAt: Date | null;
  readonly draftPeriods: readonly DraftPeriod[];
  readonly stage: PullRequestStage;
  readonly updatedAt: Date;
  // When it last closed, merged or reopened, as Spotlight tells other contexts. Each is later than the one before, also in one second of GitHub's, so they needn't work out the order themselves. Null while it never closed, as far as Spotlight knows.
  readonly stateAt: Date | null;
  readonly reverts: RevertTarget | null;
  // Why this revert reverts, as its description says.
  readonly revertReason: string | null;
  readonly reviews: readonly PullRequestReview[];
  readonly dismissedReviews: readonly number[];
  readonly comments: readonly number[];
  readonly deletedComments: readonly number[];
  readonly botComments: readonly BotComment[];
  readonly threads: readonly PullRequestThread[];
  readonly revertedBy: PullRequestUrl | null;
  // Why it was reverted, as the description of the revert says.
  readonly revertedBecause: string | null;
  readonly mergeable: boolean | null;
  // The branch it merges into, as GitHub last said when asked whether it merges. Null until then.
  readonly base: string | null;
  // When Spotlight next asks GitHub whether it merges: when it opens, when its head or its base moves. Null while nothing is to ask.
  readonly mergeabilityDue: MergeabilityDue | null;
  readonly headChecks: PullRequestChecks | null;
}

const UPDATED = 'pull-request.updated';

const notUpdated = (event: DomainEvent): boolean => event.kind !== UPDATED;

const sameSize = (
  one: PullRequestSize | null,
  other: PullRequestSize | null,
): boolean =>
  one === other ||
  (one !== null &&
    other !== null &&
    one.additions === other.additions &&
    one.deletions === other.deletions &&
    one.changedFiles === other.changedFiles);

const sameTime = (one: Date | null, other: Date | null): boolean =>
  (one?.getTime() ?? null) === (other?.getTime() ?? null);

const laterOf = (one: Date, other: Date | null): Date =>
  other && other.getTime() > one.getTime() ? other : one;

const normalOf = (repository: Repository): Repository =>
  Repository.of(repository.value.toLowerCase());

export class PullRequest extends EventRecorder {
  private constructor(
    readonly workspaceId: WorkspaceId,
    readonly url: PullRequestUrl,
    readonly repository: Repository,
    readonly number: number,
    private readonly props: Props,
    readonly version: number,
    readonly isStored: boolean,
  ) {
    super();
  }

  static fromWebhook(
    workspaceId: WorkspaceId,
    snapshot: PullRequestSnapshot,
    now: Date,
  ): PullRequest | null {
    const closedAt = snapshot.state === 'open' ? null : snapshot.closedAt;
    const updatedAt = laterOf(
      closedAt ?? snapshot.openedAt,
      snapshot.updatedAt,
    );

    if (pastRetention({ state: snapshot.state, closedAt, updatedAt }, now)) {
      return null;
    }

    const repository = normalOf(snapshot.repository);
    const created = new PullRequest(
      workspaceId,
      snapshot.url,
      repository,
      snapshot.number,
      {
        title: snapshot.title,
        author: snapshot.author,
        authorIsBot: snapshot.authorIsBot,
        branch: snapshot.branch,
        size: snapshot.size,
        openedAt: snapshot.openedAt,
        draft: snapshot.draft,
        readyForReviewAt: snapshot.draft
          ? null
          : (snapshot.markedReadyAt ?? snapshot.openedAt),
        draftPeriods:
          snapshot.draft && snapshot.markedDraftAt
            ? [DraftPeriod.openedAt(snapshot.markedDraftAt)]
            : [],
        stage:
          snapshot.state === 'open'
            ? { kind: snapshot.state }
            : { kind: snapshot.state, closedAt },
        updatedAt,
        stateAt: closedAt,
        reverts: revertTargetOf(snapshot),
        revertReason: revertReasonOf(snapshot),
        reviews: [],
        dismissedReviews: [],
        comments: [],
        deletedComments: [],
        botComments: [],
        threads: [],
        revertedBy: null,
        revertedBecause: null,
        mergeable: null,
        base: null,
        mergeabilityDue:
          snapshot.state === 'open' ? MergeabilityDue.at(now) : null,
        headChecks: null,
      },
      0,
      false,
    );
    created.recordUpdated();

    if (snapshot.state === 'merged') {
      created.recordRevertMerged();
    }

    return created;
  }

  // A pull request that Spotlight first hears of by its close is taken in as it was while open, then closed, so its close is announced as for any other.
  static fromCloseWebhook(
    workspaceId: WorkspaceId,
    snapshot: PullRequestSnapshot,
    closing: PullRequestClosing,
    now: Date,
  ): PullRequest | null {
    return PullRequest.openedThenClosed(workspaceId, snapshot, now, (opened) =>
      opened.closing(closing, false),
    );
  }

  // A pull request that Spotlight first hears of by its reopening is taken in as GitHub shows it, and its reopening is announced as for any other.
  static fromReopenWebhook(
    workspaceId: WorkspaceId,
    snapshot: PullRequestSnapshot,
    reopening: PullRequestReopening,
    now: Date,
  ): PullRequest | null {
    return (
      PullRequest.fromWebhook(workspaceId, snapshot, now)?.reopenedBy(
        reopening,
      ) ?? null
    );
  }

  // A pull request whose webhooks never came, found by asking GitHub, is taken in as if they had: opened, then closed as a reconciled close if GitHub has closed it.
  static fromReconciliation(
    workspaceId: WorkspaceId,
    snapshot: PullRequestSnapshot,
    closing: PullRequestClosing | null,
    now: Date,
  ): PullRequest | null {
    if (!closing) {
      return snapshot.state === 'open'
        ? PullRequest.fromWebhook(workspaceId, snapshot, now)
        : null;
    }

    return PullRequest.openedThenClosed(workspaceId, snapshot, now, (opened) =>
      opened.reconcileClose(closing),
    );
  }

  // A pull request first heard of by a snapshot that shows it closed is taken in with its close, as its own webhook may come after, or never.
  static firstShownBy(
    workspaceId: WorkspaceId,
    snapshot: PullRequestSnapshot,
    now: Date,
  ): PullRequest | null {
    const closing = closingOf(snapshot);

    return closing === null || closing === 'unproven'
      ? PullRequest.fromWebhook(workspaceId, snapshot, now)
      : PullRequest.fromReconciliation(workspaceId, snapshot, closing, now);
  }

  private static openedThenClosed(
    workspaceId: WorkspaceId,
    snapshot: PullRequestSnapshot,
    now: Date,
    close: (opened: PullRequest) => PullRequest,
  ): PullRequest | null {
    if (!PullRequest.fromWebhook(workspaceId, snapshot, now)) {
      return null;
    }

    const opened = PullRequest.fromWebhook(
      workspaceId,
      { ...snapshot, state: 'open' },
      now,
    );

    return opened ? close(opened) : null;
  }

  static rehydrate(
    input: {
      workspaceId: WorkspaceId;
      url: PullRequestUrl;
      repository: Repository;
      number: number;
      version: number;
      headChecks?: PullRequestChecks | null;
      mergeabilityDue?: MergeabilityDue | null;
      base?: string | null;
    } & Omit<Props, 'headChecks' | 'mergeabilityDue' | 'base'>,
  ): PullRequest {
    if (!Number.isInteger(input.version) || input.version < 0) {
      throw new InconsistentStateError(
        'pull request',
        `has an impossible version (${input.version})`,
      );
    }

    return new PullRequest(
      input.workspaceId,
      input.url,
      input.repository,
      input.number,
      {
        title: input.title,
        author: input.author,
        authorIsBot: input.authorIsBot,
        branch: input.branch,
        size: input.size,
        openedAt: input.openedAt,
        draft: input.draft,
        readyForReviewAt: input.readyForReviewAt,
        draftPeriods: input.draftPeriods,
        stage: input.stage,
        updatedAt: input.updatedAt,
        stateAt: input.stateAt,
        reverts: input.reverts,
        revertReason: input.revertReason,
        reviews: input.reviews,
        dismissedReviews: input.dismissedReviews,
        comments: input.comments,
        deletedComments: input.deletedComments,
        botComments: input.botComments,
        threads: input.threads,
        revertedBy: input.revertedBy,
        revertedBecause: input.revertedBecause,
        mergeable: input.mergeable,
        base: input.base ?? null,
        mergeabilityDue: input.mergeabilityDue ?? null,
        headChecks: input.headChecks ?? null,
      },
      input.version,
      true,
    );
  }

  get title(): string {
    return this.props.title;
  }

  get author(): string | null {
    return this.props.author;
  }

  get authorIsBot(): boolean {
    return this.props.authorIsBot;
  }

  get branch(): string | null {
    return this.props.branch;
  }

  get size(): PullRequestSize | null {
    return this.props.size;
  }

  get openedAt(): Date {
    return this.props.openedAt;
  }

  get draft(): boolean {
    return this.props.draft;
  }

  get readyForReviewAt(): Date | null {
    return this.props.readyForReviewAt;
  }

  get draftPeriods(): readonly DraftPeriod[] {
    return this.props.draftPeriods;
  }

  get stage(): PullRequestStage {
    return this.props.stage;
  }

  get state(): PullRequestState {
    return this.props.stage.kind;
  }

  get closedAt(): Date | null {
    return closedAtOf(this.props.stage);
  }

  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  get stateAt(): Date | null {
    return this.props.stateAt;
  }

  get reverts(): RevertTarget | null {
    return this.props.reverts;
  }

  get revertReason(): string | null {
    return this.props.revertReason;
  }

  get reviews(): readonly PullRequestReview[] {
    return this.props.reviews;
  }

  get dismissedReviews(): readonly number[] {
    return this.props.dismissedReviews;
  }

  // Whether a person dismissed the review, though it may not be recorded yet.
  dismissed(reviewId: number): boolean {
    return this.props.dismissedReviews.includes(reviewId);
  }

  get comments(): readonly number[] {
    return this.props.comments;
  }

  get deletedComments(): readonly number[] {
    return this.props.deletedComments;
  }

  get botComments(): readonly BotComment[] {
    return this.props.botComments;
  }

  get threads(): readonly PullRequestThread[] {
    return this.props.threads;
  }

  get revertedBy(): PullRequestUrl | null {
    return this.props.revertedBy;
  }

  get revertedBecause(): string | null {
    return this.props.revertedBecause;
  }

  get mergeable(): boolean | null {
    return this.props.mergeable;
  }

  get base(): string | null {
    return this.props.base;
  }

  get headChecks(): PullRequestChecks | null {
    return this.props.headChecks;
  }

  get mergeabilityDue(): MergeabilityDue | null {
    return this.props.mergeabilityDue;
  }

  get merged(): boolean {
    return this.state === 'merged';
  }

  isPastRetention(now: Date): boolean {
    return pastRetention(
      {
        state: this.state,
        closedAt: this.closedAt,
        updatedAt: this.props.updatedAt,
      },
      now,
    );
  }

  updateFrom(snapshot: PullRequestSnapshot): PullRequest {
    if (!snapshot.url.equals(this.url)) {
      return this;
    }

    const readiedEarlier =
      !snapshot.draft &&
      snapshot.markedReadyAt !== null &&
      (this.props.readyForReviewAt === null ||
        snapshot.markedReadyAt.getTime() <
          this.props.readyForReviewAt.getTime());

    if (
      snapshot.updatedAt !== null &&
      snapshot.updatedAt.getTime() < this.props.updatedAt.getTime()
    ) {
      return readiedEarlier
        ? this.withEvent({
            ...this.props,
            readyForReviewAt: snapshot.markedReadyAt,
          })
        : this;
    }

    const { stage, announced } = this.stageShownBy(snapshot);
    const reopened = this.state !== 'open' && stage.kind === 'open';
    const next: Props = {
      ...this.props,
      title: snapshot.title,
      author: snapshot.author ?? this.props.author,
      authorIsBot: nonEmpty(snapshot.author)
        ? snapshot.authorIsBot
        : this.props.authorIsBot,
      branch: snapshot.branch ?? this.props.branch,
      size: snapshot.size ?? this.props.size,
      openedAt: snapshot.openedAt,
      draft: snapshot.draft,
      readyForReviewAt: readiedEarlier
        ? snapshot.markedReadyAt
        : (this.props.readyForReviewAt ??
          (snapshot.draft
            ? null
            : (snapshot.markedReadyAt ??
              laterOf(this.props.updatedAt, snapshot.updatedAt)))),
      draftPeriods: this.nextDraftPeriods(snapshot),
      stage,
      updatedAt: laterOf(this.props.updatedAt, snapshot.updatedAt),
      stateAt: announced?.stateAt ?? this.props.stateAt,
      ...(reopened
        ? this.mergeabilityAsked(snapshot.updatedAt ?? this.props.updatedAt)
        : {}),
      reverts: revertTargetOf({
        title: snapshot.title,
        body: snapshot.body,
        repository: this.repository,
      }),
      revertReason: revertReasonOf({
        title: snapshot.title,
        body: snapshot.body,
        repository: this.repository,
      }),
    };

    if (this.unchanged(next)) {
      return sameTime(next.updatedAt, this.props.updatedAt)
        ? this
        : this.withoutEvent(next);
    }

    const updated = this.withEvent(next);

    if (this.state !== 'merged' && stage.kind === 'merged') {
      updated.recordRevertMerged();
    }

    return announced ? updated.noticed(announced) : updated;
  }

  recordReview(
    review: PullRequestReview,
    said: ReviewSaid | null = null,
  ): PullRequest {
    if (this.props.reviews.some((each) => each.id === review.id)) {
      return this;
    }

    const recorded = this.withEvent({
      ...this.props,
      reviews: [...this.props.reviews, review],
    });

    const submitted =
      said && nonEmpty(said.body.trim())
        ? recorded.noticed(
            new PullRequestReviewSubmitted(this.workspaceId, this.url, {
              id: review.id,
              state: review.state,
              body: said.body,
              login: review.login,
              byBot: review.byBot,
              outside: said.outside,
              submittedAt: review.at,
              commitId: said.commitId,
            }),
          )
        : recorded;

    // Its dismissal arrived first: it is announced after the review, so what the review recorded is retracted.
    return submitted !== recorded &&
      this.props.dismissedReviews.includes(review.id)
      ? submitted.noticed(
          new PullRequestReviewDismissed(this.workspaceId, this.url, review.id),
        )
      : submitted;
  }

  // GitHub reported the close with its webhook. A pull request that is already closed or merged stays as it is, so each close is announced once, whichever way Spotlight learned of it first. A close that arrives after GitHub showed the pull request open again is over, so it changes nothing.
  closedBy(closing: PullRequestClosing): PullRequest {
    return closing.merge === null && this.reopenedSince(closing.closedAt)
      ? this
      : this.closing(closing, false);
  }

  // GitHub closed the pull request, but its webhook never came, and Spotlight found out by asking GitHub.
  reconcileClose(closing: PullRequestClosing): PullRequest {
    return this.closing(closing, true);
  }

  // Its base may have moved while it was closed, so whether it merges is read again. A reopen of a merged pull request, or older than the close of a closed one, is over, so it changes nothing. One in the second of the close came after it, as only a closed pull request reopens.
  reopenedBy(reopening: PullRequestReopening): PullRequest {
    const { reopenedAt } = reopening;

    if (
      this.state === 'merged' ||
      (this.state === 'closed' && this.olderThanClose(reopenedAt))
    ) {
      return this;
    }

    const updatedAt = laterOf(this.props.updatedAt, reopenedAt);
    const stateAt = this.nextStateAt(updatedAt);
    const next: Props = {
      ...this.props,
      ...this.mergeabilityAsked(reopenedAt ?? this.props.updatedAt),
      updatedAt,
      stateAt,
    };
    const reopened =
      this.state === 'closed'
        ? this.withEvent({
            ...next,
            stage: { kind: PULL_REQUEST_LIFECYCLE.next('reopen', this.state) },
          })
        : this.withoutEvent(next);

    return reopened.noticed(
      new PullRequestReopened(
        this.workspaceId,
        this.url,
        reopening.repository,
        reopening.gitHubId,
        reopenedAt,
        stateAt,
      ),
    );
  }

  // A push that arrives after a newer one says nothing of the head.
  recordPush(pushing: PullRequestPushing): PullRequest {
    const known = this.props.headChecks;

    if (known?.pushedAfter(pushing.pushedAt)) {
      return this;
    }

    return this.withoutEvent({
      ...this.props,
      mergeable: null,
      mergeabilityDue:
        this.state === 'open' ? MergeabilityDue.at(pushing.pushedAt) : null,
      headChecks: known
        ? known.pushedTo(pushing.head, pushing.pushedAt)
        : PullRequestChecks.pushed(pushing.head, pushing.pushedAt),
    }).noticed(
      new PullRequestPushed(
        this.workspaceId,
        this.url,
        pushing.repository,
        pushing.head,
        pushing.baseTip,
        pushing.pushedBy,
        pushing.byBot,
        pushing.pushedAt,
      ),
    );
  }

  // The base took work: whether it still merges is asked again, while what is known stays, so the same conflict is not raised again.
  baseMoved(now: Date): PullRequest {
    return this.state === 'open'
      ? this.withoutEvent({
          ...this.props,
          mergeabilityDue: MergeabilityDue.at(now),
        })
      : this;
  }

  // Whether the read would raise a conflict: only then is its cause asked of commit order.
  raisesConflict(read: MergeabilityRead): boolean {
    return (
      this.state === 'open' &&
      read.state === 'open' &&
      read.mergeable === false &&
      this.props.mergeable !== false
    );
  }

  // A conflict is raised once while the pull request conflicts: when it is first read conflicting after it opened, after its head moved, or when its base moving made it conflict. An answer to an earlier ask is stale once a push, base move or reopening asked anew, so it changes nothing: the new ask is read.
  // It came of the base moving when commit order says the base took work under the head after its push (#1366): the read carries that answer. An unknown cause is the run's.
  readMergeability(
    read: MergeabilityRead,
    now: Date,
    asked: MergeabilityDue | null = this.props.mergeabilityDue,
  ): PullRequest {
    if (asked !== null && !asked.sameAs(this.props.mergeabilityDue)) {
      return this;
    }

    if (this.state !== 'open' || read.state !== 'open') {
      return this.props.mergeabilityDue === null
        ? this
        : this.withoutEvent({ ...this.props, mergeabilityDue: null });
    }

    if (read.mergeable === null) {
      return this.mergeabilityUnread(now);
    }

    const next = this.withoutEvent({
      ...this.props,
      mergeable: read.mergeable,
      base: read.base ?? this.props.base,
      mergeabilityDue: null,
    });

    return read.mergeable || this.props.mergeable === false
      ? next
      : next.noticed(
          new PullRequestConflicted(
            this.workspaceId,
            this.url,
            this.repository,
            read.branch ?? this.props.branch,
            read.base ?? this.props.base ?? 'its base branch',
            read.baseMoved,
            now,
          ),
        );
  }

  // GitHub gave no answer: it is asked again after a longer wait, and no more once the reads ran out, until its head or base moves.
  mergeabilityUnread(
    now: Date,
    asked: MergeabilityDue | null = this.props.mergeabilityDue,
  ): PullRequest {
    const due = this.props.mergeabilityDue;

    return due === null || (asked !== null && !asked.sameAs(due))
      ? this
      : this.withoutEvent({
          ...this.props,
          mergeabilityDue: due.unknownAt(now),
        });
  }

  // GitHub's allowance for background work is spent: the read waits for its reset.
  mergeabilityHeldUntil(resetsAt: Date): PullRequest {
    const due = this.props.mergeabilityDue;

    return due === null
      ? this
      : this.withoutEvent({
          ...this.props,
          mergeabilityDue: due.heldUntil(resetsAt),
        });
  }

  // Keeps what GitHub reported of the checks on the head until the pull request merges, so nobody has to ask GitHub to show it. A closed one can open again, and its reopen can arrive after its checks.
  reportCheckSuite(report: CheckSuiteReport): PullRequest {
    if (this.state === 'merged') {
      return this;
    }

    const known = this.props.headChecks;
    const next = known
      ? known.reported(report)
      : PullRequestChecks.first(report);

    return next === known
      ? this
      : this.withoutEvent({ ...this.props, headChecks: next });
  }

  // Keeps when to run again the checks GitHub failed before they started on the head, while the pull request is open.
  scheduleRerun(head: string, rerun: SuiteRerun): PullRequest {
    if (this.state !== 'open') {
      return this;
    }

    const known = this.props.headChecks;
    const next = known
      ? known.rerunning(head, rerun)
      : PullRequestChecks.rerunFirst(head, rerun);

    return next === known
      ? this
      : this.withoutEvent({ ...this.props, headChecks: next });
  }

  dueReruns(now: Date): readonly SuiteRerun[] {
    return this.state === 'open'
      ? (this.props.headChecks?.rerunsDueBy(now) ?? [])
      : [];
  }

  requestReruns(suites: readonly number[], at: Date): PullRequest {
    const known = this.props.headChecks;
    const next = known?.rerunsRequested(suites, at) ?? null;

    return next === known
      ? this
      : this.withoutEvent({ ...this.props, headChecks: next });
  }

  // GitHub would not run the checks again, so they reach the change as failed after all.
  refuseRerun(rerun: SuiteRerun): PullRequest {
    const known = this.props.headChecks;

    if (!known) {
      return this;
    }

    const { next, refused } = known.rerunRefused(rerun);

    return refused
      ? this.withoutEvent({ ...this.props, headChecks: next }).noticed(
          new ChecksRerunRefused(
            this.workspaceId,
            this.url,
            this.repository,
            this.props.branch,
            refused.checks,
          ),
        )
      : this;
  }

  dismissReview(id: number): PullRequest {
    if (this.props.dismissedReviews.includes(id)) {
      return this;
    }

    const next = {
      ...this.props,
      dismissedReviews: [...this.props.dismissedReviews, id],
    };

    return this.props.reviews.some((each) => each.id === id)
      ? this.withEvent(next).noticed(
          new PullRequestReviewDismissed(this.workspaceId, this.url, id),
        )
      : this.withoutEvent(next);
  }

  recordComment(comment: PullRequestComment): PullRequest {
    const redelivered =
      comment.action === 'created' && this.knowsComment(comment);
    const recorded = comment.byBot
      ? this.botCommented(comment)
      : this.peopleCommented(comment);

    if (!comment.details || redelivered) {
      return recorded;
    }

    return recorded.noticed(
      new ReviewCommentReceived(this.workspaceId, comment.action, this.url, {
        id: comment.id,
        inReplyToId: comment.inReplyToId,
        login: comment.login,
        byBot: comment.byBot,
        ...comment.details,
      }),
    );
  }

  private knowsComment(comment: PullRequestComment): boolean {
    return comment.byBot
      ? this.props.botComments.some((each) =>
          each.isComment(comment.id, comment.on),
        )
      : this.props.comments.includes(comment.id) ||
          this.props.deletedComments.includes(comment.id);
  }

  private peopleCommented(comment: PullRequestComment): PullRequest {
    if (comment.on === 'conversation') {
      return this;
    }

    const known = this.props.comments.includes(comment.id);
    const deleted = this.props.deletedComments.includes(comment.id);

    if (comment.action === 'deleted' && !deleted) {
      const next = {
        ...this.props,
        comments: this.props.comments.filter((each) => each !== comment.id),
        deletedComments: [...this.props.deletedComments, comment.id],
      };

      return known ? this.withEvent(next) : this.withoutEvent(next);
    }

    if (comment.action === 'created' && !known && !deleted) {
      return this.withEvent({
        ...this.props,
        comments: [...this.props.comments, comment.id],
      });
    }

    return this;
  }

  resolveThread(thread: PullRequestThread): PullRequest {
    const known = this.props.threads.find((each) => each.id === thread.id);

    if (!thread.byBot || (known && known.resolved === thread.resolved)) {
      return this;
    }

    return this.withEvent({
      ...this.props,
      threads: [
        ...this.props.threads.filter((each) => each.id !== thread.id),
        thread,
      ],
    });
  }

  recordRevert(revert: PullRequestUrl, because: string | null): PullRequest {
    if (
      !this.merged ||
      revert.equals(this.url) ||
      (this.props.revertedBy?.equals(revert) &&
        this.props.revertedBecause === because)
    ) {
      return this;
    }

    return this.withEvent({
      ...this.props,
      revertedBy: revert,
      revertedBecause: because,
    });
  }

  purge(): PullRequest {
    const purged = this.next(this.props, notUpdated);
    purged.record(
      new PullRequestPurged(this.workspaceId, this.url, this.props.updatedAt),
    );

    return purged;
  }

  // What GitHub's snapshot says of the state, and what to announce of it. It can show a close, a merge or a reopen whose own webhook never came, so Spotlight announces it, a close as reconciled.
  private stageShownBy(snapshot: PullRequestSnapshot): {
    readonly stage: PullRequestStage;
    readonly announced: PullRequestClosed | PullRequestReopened | null;
  } {
    const merge = mergeOf(snapshot.state === 'merged', snapshot.mergeCommit);
    // A merge is announced only with its commit, so a snapshot of a merge without one changes no state until a close proves it.
    const settled =
      this.state === 'merged' ||
      merge.outcome === 'unproven' ||
      (this.state === 'closed' &&
        snapshot.state === 'open' &&
        !this.newerThanClose(snapshot.updatedAt)) ||
      (snapshot.state === 'closed' && this.reopenedSince(snapshot.closedAt));
    const state =
      settled || snapshot.state === this.state
        ? this.state
        : PULL_REQUEST_LIFECYCLE.next(ENTERED_BY[snapshot.state], this.state);

    if (state === 'open') {
      return {
        stage: { kind: state },
        announced:
          this.state === 'open'
            ? null
            : new PullRequestReopened(
                this.workspaceId,
                this.url,
                snapshot.repository,
                snapshot.gitHubId,
                snapshot.updatedAt,
                this.nextStateAt(
                  laterOf(this.props.updatedAt, snapshot.updatedAt),
                ),
              ),
      };
    }

    const closedAt =
      this.state === 'merged'
        ? this.closedAt
        : (snapshot.closedAt ?? this.closedAt);

    return {
      stage: { kind: state, closedAt },
      announced:
        state === this.state
          ? null
          : new PullRequestClosed(
              this.workspaceId,
              this.url,
              snapshot.repository,
              snapshot.gitHubId,
              merge.outcome === 'merged' ? merge.merge : null,
              closedAt,
              this.nextStateAt(
                closedAt ?? laterOf(this.props.updatedAt, snapshot.updatedAt),
              ),
              true,
            ),
    };
  }

  // The time of its next close, merge or reopen: GitHub's, moved on where it isn't later than the one before.
  private nextStateAt(at: Date): Date {
    const { stateAt } = this.props;
    // A close that an older version recorded left its time alone.
    const last = stateAt ? laterOf(stateAt, this.closedAt) : this.closedAt;

    return last && last.getTime() >= at.getTime()
      ? new Date(last.getTime() + 1)
      : at;
  }

  // Whether GitHub showed the pull request open after a close at that time. A merged pull request never opens again, so this is not asked of a merge.
  private reopenedSince(closedAt: Date | null): boolean {
    return (
      this.state === 'open' &&
      closedAt !== null &&
      closedAt.getTime() < this.props.updatedAt.getTime()
    );
  }

  private mergeabilityAsked(
    at: Date,
  ): Pick<Props, 'mergeable' | 'mergeabilityDue'> {
    return { mergeable: null, mergeabilityDue: MergeabilityDue.at(at) };
  }

  // GitHub can report another change in the second it reopens, so a reopen is compared with the close, not with what came last.
  private olderThanClose(at: Date | null): boolean {
    return at !== null && at.getTime() < this.lastClosedAt.getTime();
  }

  private newerThanClose(at: Date | null): boolean {
    return at !== null && at.getTime() > this.lastClosedAt.getTime();
  }

  private get lastClosedAt(): Date {
    return this.closedAt ?? this.props.updatedAt;
  }

  private botCommented(comment: PullRequestComment): PullRequest {
    const known = this.props.botComments.find((each) =>
      each.isComment(comment.id, comment.on),
    );
    const deleted = comment.action === 'deleted';

    if (
      !nonEmpty(comment.login) ||
      comment.action === 'edited' ||
      known?.deleted ||
      (known && !deleted)
    ) {
      return this;
    }

    const next = {
      ...this.props,
      botComments: [
        ...this.props.botComments.filter((each) => each !== known),
        BotComment.of({
          id: comment.id,
          on: comment.on,
          login: comment.login,
          opensThread: comment.on === 'line' && comment.inReplyToId === null,
          deleted,
        }),
      ],
    };

    return deleted && !known ? this.withoutEvent(next) : this.withEvent(next);
  }

  private nextDraftPeriods(
    snapshot: PullRequestSnapshot,
  ): readonly DraftPeriod[] {
    const periods = this.props.draftPeriods;
    const open = DraftPeriod.openOf(periods);
    const lastUpdatedAt = snapshot.updatedAt ?? this.props.updatedAt;

    const wasReady =
      this.props.readyForReviewAt !== null || snapshot.markedDraftAt !== null;

    if (snapshot.draft && !open && wasReady) {
      return [
        ...periods,
        DraftPeriod.openedAt(snapshot.markedDraftAt ?? lastUpdatedAt),
      ];
    }

    if (!snapshot.draft && open) {
      return [
        ...periods.slice(0, -1),
        open.closedAt(snapshot.markedReadyAt ?? lastUpdatedAt),
      ];
    }

    return periods;
  }

  private unchanged(next: Props): boolean {
    return (
      next.title === this.props.title &&
      next.author === this.props.author &&
      next.authorIsBot === this.props.authorIsBot &&
      next.branch === this.props.branch &&
      sameSize(next.size, this.props.size) &&
      sameTime(next.openedAt, this.props.openedAt) &&
      next.draft === this.props.draft &&
      sameTime(next.readyForReviewAt, this.props.readyForReviewAt) &&
      DraftPeriod.sameAll(next.draftPeriods, this.props.draftPeriods) &&
      next.stage.kind === this.state &&
      sameTime(closedAtOf(next.stage), this.closedAt) &&
      sameRevertTarget(next.reverts, this.props.reverts) &&
      next.revertReason === this.props.revertReason
    );
  }

  private withEvent(next: Props): PullRequest {
    const changed = this.next(next, notUpdated);
    changed.recordUpdated();

    return changed;
  }

  // Every close goes through here, and announces itself once. A merge also applies to a closed pull request: it was reopened in between, and Spotlight did not hear of it.
  private closing(
    closing: PullRequestClosing,
    reconciled: boolean,
  ): PullRequest {
    const event = closing.merge ? 'merge' : 'close';

    if (!PULL_REQUEST_LIFECYCLE.can(event, this.state)) {
      return this;
    }

    const state = PULL_REQUEST_LIFECYCLE.next(event, this.state);
    const closedAt = closing.closedAt ?? this.closedAt;
    const updatedAt = laterOf(this.props.updatedAt, closedAt);
    const stateAt = this.nextStateAt(closedAt ?? updatedAt);
    const updated = this.withEvent({
      ...this.props,
      stage: { kind: state, closedAt },
      updatedAt,
      stateAt,
      mergeabilityDue: null,
    });

    if (state === 'merged') {
      updated.recordRevertMerged();
    }

    return updated.noticed(
      new PullRequestClosed(
        this.workspaceId,
        this.url,
        closing.repository,
        closing.gitHubId,
        closing.merge,
        closing.closedAt,
        stateAt,
        reconciled,
      ),
    );
  }

  private withoutEvent(next: Props): PullRequest {
    return this.next(next, () => true);
  }

  private noticed(event: DomainEvent): PullRequest {
    const noticing = this.next(this.props, () => true);
    noticing.record(event);

    return noticing;
  }

  private next(
    next: Props,
    including: (event: DomainEvent) => boolean,
  ): PullRequest {
    const succeeded = new PullRequest(
      this.workspaceId,
      this.url,
      this.repository,
      this.number,
      next,
      this.version,
      this.isStored,
    );
    succeeded.inheritEvents(this, including);

    return succeeded;
  }

  private recordUpdated(): void {
    this.record(
      new PullRequestUpdated(this.workspaceId, this.updatedPullRequest()),
    );
  }

  private recordRevertMerged(): void {
    if (this.props.reverts) {
      this.record(
        new PullRequestRevertMerged(
          this.workspaceId,
          this.url,
          this.repository,
          this.props.reverts,
          this.props.revertReason,
          this.closedAt,
        ),
      );
    }
  }

  private updatedPullRequest(): UpdatedPullRequest {
    return {
      pullRequest: this.url,
      repository: this.repository,
      number: this.number,
      title: this.props.title,
      author: this.props.author,
      authorIsBot: this.props.authorIsBot,
      branch: this.props.branch,
      additions: this.props.size?.additions ?? null,
      deletions: this.props.size?.deletions ?? null,
      changedFiles: this.props.size?.changedFiles ?? null,
      openedAt: this.props.openedAt,
      state: this.state,
      closedAt: this.closedAt,
      updatedAt: this.props.updatedAt,
      readyForReviewAt: this.props.readyForReviewAt,
      draftPeriods: this.props.draftPeriods,
      reviews: this.props.reviews,
      dismissedReviews: this.props.dismissedReviews,
      reviewComments: this.props.comments.length,
      botComments: this.props.botComments,
      threads: this.props.threads,
      isRevert: this.props.reverts !== null,
      revertedBy: this.props.revertedBy,
      revertedBecause: this.props.revertedBecause,
      version: this.isStored ? this.version + 1 : this.version,
    };
  }
}
