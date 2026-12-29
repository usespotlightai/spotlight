import { PushDiffLeaseReleased } from '@change-review/domain/events/push-diff-lease-released.event';
import { PushDiffRecorded } from '@change-review/domain/events/push-diff-recorded.event';
import { PushDiffRequeued } from '@change-review/domain/events/push-diff-requeued.event';
import { PushDiffReservationDropped } from '@change-review/domain/events/push-diff-reservation-dropped.event';
import { PushDiffUnclaimed } from '@change-review/domain/events/push-diff-unclaimed.event';
import { InvalidPushDiffError } from '@change-review/domain/exceptions/invalid-push-diff.error';
import { PushDiffNotLeasedError } from '@change-review/domain/exceptions/push-diff-not-leased.error';
import { PushDiffStateConflictError } from '@change-review/domain/exceptions/push-diff-state-conflict.error';
import {
  PUSH_DIFF_LIFECYCLE,
  type PushDiffStatus,
} from '@change-review/domain/lifecycles/push-diff.lifecycle';
import type { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import type { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import type { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import {
  RunnerAssignment,
  type RunnerHistory,
  waitExpiredSince,
} from '@change-review/domain/value-objects/runner-assignment.vo';
import type { RunnerClaim } from '@change-review/domain/value-objects/runner-claim.vo';
import { startOf } from '@shared-kernel/domain/cut';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import type { ProvisionFailure } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import type { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { RunnerReservation } from '@shared-kernel/domain/value-objects/runner-reservation.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MAX_FAILURE = 2_000;

const failureOf = (reason: string): string =>
  startOf(reason.trim(), MAX_FAILURE) || 'The runner gave no reason.';

export type PushSettlement =
  | 'stacked'
  | 'shown'
  | 'superseded'
  | 'task-gone'
  | { readonly refused: string };

type Outcome =
  | { readonly event: 'fail'; readonly failure: string }
  | { readonly event: 'diff' | 'supersede' };

const outcomeOf = (settlement: PushSettlement): Outcome => {
  if (typeof settlement === 'object') {
    return { event: 'fail', failure: failureOf(settlement.refused) };
  }

  if (settlement === 'task-gone') {
    return { event: 'fail', failure: 'The task of the push is gone.' };
  }

  return {
    event:
      settlement === 'stacked' || settlement === 'shown' ? 'diff' : 'supersede',
  };
};

export type PushDiffStage = StateOf<
  PushDiffStatus,
  {
    waiting: { assignment: RunnerAssignment };
    diffed: { history: RunnerHistory };
    superseded: { history: RunnerHistory };
    failed: { history: RunnerHistory; failure: string };
  }
>;

type Waiting = Extract<PushDiffStage, { kind: 'waiting' }>;

export interface Push {
  readonly head: CommitSha;
  readonly baseTip: CommitSha;
  readonly pushedBy: Pusher | null;
  readonly pushedAt: Date;
}

export class PushDiff extends EventRecorder {
  private constructor(
    readonly id: PushDiffId,
    readonly workspaceId: WorkspaceId,
    readonly taskId: TaskId,
    readonly pullRequest: PullRequestUrl,
    readonly repository: RepositoryName,
    readonly push: Push,
    readonly placement: RunnerPlacement,
    readonly stage: PushDiffStage,
    readonly recordedAt: Date,
    readonly version: number,
  ) {
    super();
  }

  static record(input: {
    id: PushDiffId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    pullRequest: PullRequestUrl;
    push: Push;
    placement: RunnerPlacement;
    now: Date;
  }): PushDiff {
    const repository = RepositoryName.ofPullRequest(input.pullRequest);

    if (!repository) {
      throw new InvalidPushDiffError(
        'needs a pull request that names its repository',
      );
    }

    const recorded = new PushDiff(
      input.id,
      input.workspaceId,
      input.taskId,
      input.pullRequest,
      repository,
      input.push,
      input.placement,
      { kind: 'waiting', assignment: RunnerAssignment.none() },
      input.now,
      0,
    );
    recorded.record(new PushDiffRecorded(input.id, input.workspaceId));

    return recorded;
  }

  static rehydrate(input: {
    id: PushDiffId;
    workspaceId: WorkspaceId;
    taskId: TaskId;
    pullRequest: PullRequestUrl;
    repository: RepositoryName;
    push: Push;
    placement: RunnerPlacement;
    stage: PushDiffStage;
    recordedAt: Date;
    version: number;
  }): PushDiff {
    if (!input.repository.isOf(input.pullRequest)) {
      throw new InconsistentStateError(
        'push diff',
        `is of repository ${input.repository.value}, not of its pull request`,
      );
    }

    return new PushDiff(
      input.id,
      input.workspaceId,
      input.taskId,
      input.pullRequest,
      input.repository,
      input.push,
      input.placement,
      input.stage,
      input.recordedAt,
      input.version,
    );
  }

  // Its commit was pushed again, after others: it is the diff of that push now, so what was pushed between them is over.
  // A runner that reads it reads on, and one already made stays made. One no runner can take any more starts afresh.
  pushedAgain(push: Push, now: Date): PushDiff {
    if (!push.head.equals(this.push.head)) {
      throw new PushDiffStateConflictError('is of another commit');
    }
    if (push.pushedAt.getTime() < this.push.pushedAt.getTime()) {
      return this;
    }

    const { stage } = this;

    if (stage.kind === 'diffed') {
      return this.with(stage, { push, recordedAt: now });
    }
    if (stage.kind !== 'waiting') {
      throw new PushDiffStateConflictError(
        'has ended with no diff, so its commit has to be recorded again',
      );
    }

    const pushed = this.waitExpiredAt(now)
      ? this.startedAfresh(stage, push, now)
      : this.with(stage, { push, recordedAt: now });
    pushed.record(new PushDiffRecorded(this.id, this.workspaceId));

    return pushed;
  }

  private startedAfresh(stage: Waiting, push: Push, now: Date): PushDiff {
    const { assignment } = stage;
    const fresh = this.with(
      { ...stage, assignment: assignment.restarted() },
      { push, recordedAt: now },
    );
    fresh.recordReservationDropped(assignment.reservation);

    return this.leaseReleased(assignment.claim.claimedBy, fresh);
  }

  get status(): PushDiffStatus {
    return this.stage.kind;
  }

  get failure(): string | null {
    return this.stage.kind === 'failed' ? this.stage.failure : null;
  }

  get assignment(): RunnerAssignment {
    return this.stage.kind === 'waiting'
      ? this.stage.assignment
      : RunnerAssignment.after(this.stage.history);
  }

  get claim(): RunnerClaim {
    return this.assignment.claim;
  }

  get reservation(): RunnerReservation | null {
    return this.assignment.reservation;
  }

  get provisioning(): Provisioning {
    return this.assignment.provisioning;
  }

  claimableAt(now: Date, by: RunnerId | null = null): boolean {
    return (
      this.stage.kind === 'waiting' &&
      !this.waitExpiredAt(now) &&
      this.stage.assignment.claimableAt(now, by)
    );
  }

  claimableBy(runner: RunnerId, offer: RunnerOffer, now: Date): boolean {
    return this.claimableAt(now, runner) && this.placement.matches(offer);
  }

  claimedFor(runner: RunnerId, offer: RunnerOffer, now: Date): PushDiff {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !this.claimableBy(runner, offer, now)) {
      throw new PushDiffStateConflictError(
        'is not waiting for a runner like this one to claim it',
      );
    }

    const claimed = this.with({
      ...stage,
      assignment: stage.assignment.claimedBy(runner, now),
    });

    if (!stage.assignment.isReservedFor(runner)) {
      claimed.recordReservationDropped(stage.assignment.reservation);
    }

    // The lease it had before ran out. A runner that takes the work again works on.
    const { claimedBy } = stage.assignment.claim;

    return claimedBy?.equals(runner) === true
      ? claimed
      : this.leaseReleased(claimedBy, claimed);
  }

  beingDiffedBy(runner: RunnerId, now: Date): boolean {
    return (
      this.stage.kind === 'waiting' &&
      this.stage.assignment.isLeasedBy(runner, now)
    );
  }

  get settled(): boolean {
    return PUSH_DIFF_LIFECYCLE.isTerminal(this.status);
  }

  answerableBy(runner: RunnerId, now: Date): boolean {
    return this.settled || this.beingDiffedBy(runner, now);
  }

  renewedFor(runner: RunnerId, now: Date): PushDiff {
    const stage = this.diffedBy(runner, now);

    return this.with({ ...stage, assignment: stage.assignment.renewed(now) });
  }

  unclaimedBy(runner: RunnerId, now: Date): PushDiff {
    const stage = this.diffedBy(runner, now);
    const unclaimed = this.with({
      ...stage,
      assignment: stage.assignment.unclaimed(),
    });
    unclaimed.record(new PushDiffUnclaimed(this.id, this.workspaceId));

    return unclaimed;
  }

  settledBy(runner: RunnerId, settlement: PushSettlement, now: Date): PushDiff {
    if (this.settled) {
      return this;
    }

    const stage = this.diffedBy(runner, now);
    const { history } = stage.assignment;
    const outcome = outcomeOf(settlement);

    return this.leaseReleased(
      runner,
      this.with(
        outcome.event === 'fail'
          ? {
              kind: PUSH_DIFF_LIFECYCLE.next(outcome.event, stage.kind),
              history,
              failure: outcome.failure,
            }
          : {
              kind: PUSH_DIFF_LIFECYCLE.next(outcome.event, stage.kind),
              history,
            },
      ),
    );
  }

  failedFor(runner: RunnerId, reason: string, now: Date): PushDiff {
    if (this.settled) {
      return this;
    }

    const stage = this.diffedBy(runner, now);
    const released = stage.assignment.released();

    if (released.claim.exhausted) {
      return this.leaseReleased(
        runner,
        this.with({
          kind: PUSH_DIFF_LIFECYCLE.next('fail', stage.kind),
          history: released.history,
          failure: failureOf(reason),
        }),
      );
    }

    const requeued = this.leaseReleased(
      runner,
      this.with({ ...stage, assignment: released }),
    );
    requeued.record(new PushDiffRequeued(this.id, this.workspaceId));

    return requeued;
  }

  supersededAt(now: Date): PushDiff {
    const { stage } = this;

    if (stage.kind !== 'waiting' || stage.assignment.isLeasedAt(now)) {
      return this;
    }

    const superseded = this.with({
      kind: PUSH_DIFF_LIFECYCLE.next('supersede', stage.kind),
      history: stage.assignment.history,
    });
    superseded.recordReservationDropped(stage.assignment.reservation);

    return this.leaseReleased(stage.assignment.claim.claimedBy, superseded);
  }

  waitExpiredAt(now: Date): boolean {
    return (
      this.status === 'waiting' &&
      ((this.claim.exhausted && !this.assignment.isLeasedAt(now)) ||
        waitExpiredSince(this.recordedAt, this.claim, now))
    );
  }

  expireWait(now: Date): PushDiff {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !this.waitExpiredAt(now)) {
      throw new PushDiffStateConflictError(
        'has not waited past its limit, so nobody failed to make it yet',
      );
    }

    const expired = this.with({
      kind: PUSH_DIFF_LIFECYCLE.next('expire', stage.kind),
      history: stage.assignment.history,
      failure: this.claim.exhausted
        ? 'No runner finished making the diff.'
        : 'No runner made the diff in time.',
    });
    expired.recordReservationDropped(stage.assignment.reservation);

    return this.leaseReleased(stage.assignment.claim.claimedBy, expired);
  }

  delete(): PushDiff {
    const { stage } = this;

    if (stage.kind !== 'waiting') {
      return this;
    }

    const { assignment } = stage;

    if (!assignment.holdsRunner) {
      return this;
    }

    const deleted = this.with({
      ...stage,
      assignment: assignment.withoutReservation().released(),
    });
    deleted.recordReservationDropped(assignment.reservation);

    return this.leaseReleased(assignment.claim.claimedBy, deleted);
  }

  isReservedAt(now: Date): boolean {
    return this.assignment.isReservedAt(now);
  }

  reservationExpiredAt(now: Date): boolean {
    return (
      this.status === 'waiting' && this.assignment.reservationExpiredAt(now)
    );
  }

  provisionableAt(now: Date): boolean {
    return (
      this.status === 'waiting' &&
      !this.waitExpiredAt(now) &&
      this.assignment.provisionableAt(now)
    );
  }

  reservedFor(runner: RunnerId, pool: PoolId, now: Date): PushDiff {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !this.provisionableAt(now)) {
      throw new PushDiffStateConflictError(
        'cannot be reserved for a runner to be provisioned while it is not waiting for one',
      );
    }

    return this.with({
      ...stage,
      assignment: stage.assignment.reservedFor(runner, pool, now),
    });
  }

  unreservedFor(runner: RunnerId): PushDiff {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !stage.assignment.isReservedFor(runner)) {
      return this;
    }

    const unreserved = this.with({
      ...stage,
      assignment: stage.assignment.withoutReservation(),
    });
    unreserved.recordReservationDropped(stage.assignment.reservation);

    return unreserved;
  }

  provisionFailed(
    runner: RunnerId,
    failure: ProvisionFailure,
    now: Date,
  ): PushDiff {
    const { stage } = this;

    if (
      stage.kind !== 'waiting' ||
      !stage.assignment.takesProvisionFailureFrom(runner, now)
    ) {
      return this;
    }

    const assignment = stage.assignment.provisionFailedAt(failure, now);
    const failed = assignment.provisioning.exhausted
      ? this.with({
          kind: PUSH_DIFF_LIFECYCLE.next('fail', stage.kind),
          history: assignment.history,
          failure: 'No runner could be provisioned to make the diff.',
        })
      : this.with({ ...stage, assignment });
    failed.recordReservationDropped(stage.assignment.reservation);

    return assignment.provisioning.exhausted
      ? this.leaseReleased(stage.assignment.claim.claimedBy, failed)
      : failed;
  }

  private recordReservationDropped(
    reservation: RunnerReservation | null,
  ): void {
    if (reservation) {
      this.record(
        new PushDiffReservationDropped(
          this.id,
          this.workspaceId,
          reservation.runner,
        ),
      );
    }
  }

  // Names the runner whose lease ended, also when it ran out unseen: nobody else tells that runner.
  private leaseReleased(runner: RunnerId | null, next: PushDiff): PushDiff {
    if (runner) {
      next.record(new PushDiffLeaseReleased(this.id, runner));
    }

    return next;
  }

  private diffedBy(runner: RunnerId, now: Date): Waiting {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !stage.assignment.isLeasedBy(runner, now)) {
      throw new PushDiffNotLeasedError(this.id);
    }

    return stage;
  }

  private with(
    stage: PushDiffStage,
    pushed: { readonly push: Push; readonly recordedAt: Date } = this,
  ): PushDiff {
    const next = new PushDiff(
      this.id,
      this.workspaceId,
      this.taskId,
      this.pullRequest,
      this.repository,
      pushed.push,
      this.placement,
      stage,
      pushed.recordedAt,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
