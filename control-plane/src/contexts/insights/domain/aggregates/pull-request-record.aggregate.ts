import { PullRequestBaseMovedConflict } from '@insights/domain/events/pull-request-base-moved-conflict.event';
import { PullRequestOwned } from '@insights/domain/events/pull-request-owned.event';
import { PullRequestRecordClosed } from '@insights/domain/events/pull-request-record-closed.event';
import { PullRequestRecordErased } from '@insights/domain/events/pull-request-record-erased.event';
import { PullRequestReleased } from '@insights/domain/events/pull-request-released.event';
import { PullRequestReviewTaskAdded } from '@insights/domain/events/pull-request-review-task-added.event';
import { PullRequestSeen } from '@insights/domain/events/pull-request-seen.event';
import { InvalidPullRequestRecordError } from '@insights/domain/exceptions/invalid-pull-request-record.error';
import { taskPullRequestsOf } from '@insights/domain/services/task-pull-requests';
import type { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import type { PullRequestState } from '@insights/domain/value-objects/pull-request-state';
import type {
  OwnedPullRequest,
  RunPullRequest,
} from '@insights/domain/value-objects/run-fact.vo';
import {
  SeenPullRequest,
  type SeenPullRequestFields,
} from '@insights/domain/value-objects/seen-pull-request.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface PullRequestOwner {
  readonly taskId: TaskId;
  readonly teamId: TeamId;
  readonly openedAt: Date;
}

export interface ReviewTask {
  readonly taskId: TaskId;
  readonly teamId: TeamId;
}

const assertConsistent = (record: PullRequestRecord): PullRequestRecord => {
  if (record.removable) {
    throw new InvalidPullRequestRecordError(
      'must hold what GitHub said, a conflict, a task, or a tombstone',
    );
  }
  if (record.isTombstone && record.seen !== null) {
    throw new InvalidPullRequestRecordError(
      'as a tombstone must not keep what GitHub said',
    );
  }

  return record;
};

const openedLater = (one: PullRequestOwner, other: PullRequestOwner): boolean =>
  one.openedAt.getTime() > other.openedAt.getTime();

const sameOwner = (one: PullRequestOwner, other: PullRequestOwner): boolean =>
  one.taskId.equals(other.taskId) && one.teamId.equals(other.teamId);

const finished = (state: PullRequestState): boolean => state !== 'open';

export class PullRequestRecord extends EventRecorder {
  private deleted = false;

  private constructor(
    readonly workspaceId: WorkspaceId,
    readonly pullRequest: PullRequestUrl,
    readonly seen: SeenPullRequest | null,
    readonly owner: PullRequestOwner | null,
    readonly reviewTasks: readonly ReviewTask[],
    readonly githubPurgedAt: Date | null,
    // When the pull request conflicted because its base moved after the push (#1351), whether or not its owner is known yet.
    readonly baseMovedConflicts: readonly Date[],
    readonly version: number,
  ) {
    super();
  }

  static noted(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): PullRequestRecord {
    return new PullRequestRecord(
      workspaceId,
      pullRequest,
      null,
      null,
      [],
      null,
      [],
      0,
    );
  }

  // When a task's pull requests conflicted because their base moved, while it owned them.
  static baseMovedConflictsOf(
    records: readonly PullRequestRecord[],
  ): readonly Date[] {
    return records.flatMap((each) => each.conflictsWhileOwned);
  }

  static taskPullRequestsOf(
    records: readonly PullRequestRecord[],
  ): RunPullRequest | null {
    return taskPullRequestsOf(
      records.flatMap((each) => {
        const owned = each.ownedPullRequest;
        return owned ? [owned] : [];
      }),
    );
  }

  static rehydrate(input: {
    workspaceId: WorkspaceId;
    pullRequest: PullRequestUrl;
    seen: SeenPullRequest | null;
    owner: PullRequestOwner | null;
    reviewTasks: readonly ReviewTask[];
    githubPurgedAt: Date | null;
    baseMovedConflicts?: readonly Date[];
    version: number;
  }): PullRequestRecord {
    return assertConsistent(
      new PullRequestRecord(
        input.workspaceId,
        input.pullRequest,
        input.seen,
        input.owner,
        input.reviewTasks,
        input.githubPurgedAt,
        input.baseMovedConflicts ?? [],
        input.version,
      ),
    );
  }

  get outlivesGitHub(): boolean {
    return this.owner !== null || this.reviewTasks.length > 0;
  }

  get isTombstone(): boolean {
    return this.githubPurgedAt !== null && !this.outlivesGitHub;
  }

  get removable(): boolean {
    return (
      this.seen === null &&
      this.githubPurgedAt === null &&
      this.baseMovedConflicts.length === 0 &&
      !this.outlivesGitHub
    );
  }

  get state(): PullRequestState {
    return this.seen?.state ?? 'open';
  }

  get ownedPullRequest(): OwnedPullRequest | null {
    return this.owner
      ? {
          workspaceId: this.workspaceId,
          taskId: this.owner.taskId,
          teamId: this.owner.teamId,
          pullRequest: this.pullRequest,
          state: this.state,
          openedAt: this.owner.openedAt,
          firstReviewAt: this.seen?.firstReviewAt ?? null,
          closedAt: this.seen?.closedAt ?? null,
        }
      : null;
  }

  tombstoneExpiredBefore(before: Date): boolean {
    return (
      this.isTombstone &&
      (this.githubPurgedAt?.getTime() ?? 0) < before.getTime()
    );
  }

  seenAs(fields: SeenPullRequestFields): PullRequestRecord {
    const seen = SeenPullRequest.of(fields);

    if (this.githubPurgedAt) {
      return seen.updatedAt.getTime() > this.githubPurgedAt.getTime()
        ? this.seenNow(seen, null)
        : this;
    }

    if (this.seen && !seen.saidAfter(this.seen)) {
      return this;
    }

    return this.seenNow(seen, this.githubPurgedAt);
  }

  private get conflictsWhileOwned(): readonly Date[] {
    const { owner } = this;

    return owner
      ? this.baseMovedConflicts.filter(
          (at) => at.getTime() >= owner.openedAt.getTime(),
        )
      : [];
  }

  // The task that opened it later owns it, however late Spotlight hears of an earlier one.
  assignOwner(owner: PullRequestOwner): PullRequestRecord {
    if (
      this.owner &&
      (openedLater(this.owner, owner) || sameOwner(this.owner, owner))
    ) {
      return this;
    }

    const owned = this.with({ owner });

    owned.record(
      new PullRequestOwned(
        this.workspaceId,
        this.pullRequest,
        owner.taskId,
        owner.teamId,
        this.owner?.taskId ?? null,
      ),
    );

    return finished(owned.state) ? owned.closedFor(owner) : owned;
  }

  // Only a conflict its base moving caused is kept: one of the head as pushed is the run's own. It can arrive before the task that owns it, so it is kept without one.
  conflicted(conflict: { baseMoved: boolean; at: Date }): PullRequestRecord {
    const { owner } = this;
    const { at } = conflict;

    if (
      !conflict.baseMoved ||
      this.baseMovedConflicts.some((each) => each.getTime() === at.getTime())
    ) {
      return this;
    }

    const conflicted = this.with({
      baseMovedConflicts: [...this.baseMovedConflicts, at].sort(
        (one, other) => one.getTime() - other.getTime(),
      ),
    });

    if (owner) {
      conflicted.record(
        new PullRequestBaseMovedConflict(
          this.workspaceId,
          this.pullRequest,
          owner.taskId,
        ),
      );
    }

    return conflicted;
  }

  recordReview(review: ReviewTask): PullRequestRecord {
    if (this.reviewTasks.some((each) => each.taskId.equals(review.taskId))) {
      return this;
    }

    const reviewed = this.with({ reviewTasks: [...this.reviewTasks, review] });

    reviewed.record(
      new PullRequestReviewTaskAdded(
        this.workspaceId,
        this.pullRequest,
        review.taskId,
      ),
    );

    return reviewed;
  }

  purgedByGitHub(updatedAt: Date): PullRequestRecord {
    if (
      this.seen &&
      !this.githubPurgedAt &&
      this.seen.updatedAt.getTime() > updatedAt.getTime()
    ) {
      return this;
    }

    if (
      this.githubPurgedAt &&
      this.githubPurgedAt.getTime() >= updatedAt.getTime()
    ) {
      return this;
    }

    const purged = this.with({ githubPurgedAt: updatedAt });

    if (purged.seen !== this.seen) {
      purged.record(
        new PullRequestSeen(
          this.workspaceId,
          this.pullRequest,
          this.owner?.taskId ?? null,
        ),
      );
    }

    return purged;
  }

  erasing(scope: DeletionScope): PullRequestRecord | null {
    switch (scope.kind) {
      case 'task':
        return this.withoutTask(scope.taskId);
      case 'team':
        return this.withoutTeam(scope.teamId);
      case 'workspace':
        return null;
    }
  }

  get isDeleted(): boolean {
    return this.deleted;
  }

  delete(): PullRequestRecord {
    const deleted = this.with({});

    deleted.deleted = true;
    deleted.record(
      new PullRequestRecordErased(
        this.workspaceId,
        this.pullRequest,
        this.owner?.taskId ?? null,
      ),
    );

    return deleted;
  }

  private withoutTask(taskId: TaskId): PullRequestRecord | null {
    const owned = this.owner?.taskId.equals(taskId) ?? false;
    const reviewed = this.reviewTasks.some((each) =>
      each.taskId.equals(taskId),
    );

    if (!owned && !reviewed) {
      return this;
    }

    return this.released(
      {
        owner: owned ? null : this.owner,
        reviewTasks: this.reviewTasks.filter(
          (each) => !each.taskId.equals(taskId),
        ),
      },
      [taskId],
    );
  }

  private withoutTeam(teamId: TeamId): PullRequestRecord | null {
    const owned = this.owner?.teamId.equals(teamId) ? this.owner : null;
    const reviewing = this.reviewTasks.filter((each) =>
      each.teamId.equals(teamId),
    );

    if (!owned && reviewing.length === 0) {
      return this;
    }

    return this.released(
      {
        owner: owned ? null : this.owner,
        reviewTasks: this.reviewTasks.filter(
          (each) => !each.teamId.equals(teamId),
        ),
      },
      [
        ...(owned ? [owned.taskId] : []),
        ...reviewing.map((each) => each.taskId),
      ],
    );
  }

  private released(
    change: {
      owner?: null | PullRequestOwner;
      reviewTasks?: readonly ReviewTask[];
    },
    taskIds: readonly TaskId[],
  ): PullRequestRecord | null {
    const released = this.with(
      change.owner === null ? { ...change, baseMovedConflicts: [] } : change,
    );

    if (released.removable) {
      return null;
    }

    released.record(
      new PullRequestReleased(this.workspaceId, this.pullRequest, taskIds),
    );

    return released;
  }

  private seenNow(
    seen: SeenPullRequest,
    githubPurgedAt: Date | null,
  ): PullRequestRecord {
    const before = this.state;
    const next = this.with({ seen, githubPurgedAt });

    next.record(
      new PullRequestSeen(
        this.workspaceId,
        this.pullRequest,
        this.owner?.taskId ?? null,
      ),
    );

    return this.owner && next.state !== before && finished(next.state)
      ? next.closedFor(this.owner)
      : next;
  }

  private closedFor(owner: PullRequestOwner): PullRequestRecord {
    this.record(
      new PullRequestRecordClosed(
        this.workspaceId,
        this.pullRequest,
        owner.taskId,
        owner.teamId,
        this.state === 'merged',
      ),
    );

    return this;
  }

  private with(
    change: Partial<{
      seen: SeenPullRequest | null;
      owner: PullRequestOwner | null;
      reviewTasks: readonly ReviewTask[];
      githubPurgedAt: Date | null;
      baseMovedConflicts: readonly Date[];
    }>,
  ): PullRequestRecord {
    const owner = change.owner !== undefined ? change.owner : this.owner;
    const reviewTasks = change.reviewTasks ?? this.reviewTasks;
    const githubPurgedAt =
      change.githubPurgedAt !== undefined
        ? change.githubPurgedAt
        : this.githubPurgedAt;
    const tombstone =
      githubPurgedAt !== null && owner === null && reviewTasks.length === 0;
    const next = new PullRequestRecord(
      this.workspaceId,
      this.pullRequest,
      tombstone ? null : change.seen !== undefined ? change.seen : this.seen,
      owner,
      reviewTasks,
      githubPurgedAt,
      change.baseMovedConflicts ?? this.baseMovedConflicts,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
