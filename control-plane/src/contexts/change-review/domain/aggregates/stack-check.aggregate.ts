import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { LeasedStackCheckDeleted } from '@change-review/domain/events/leased-stack-check-deleted.event';
import { StackCheckLayersFailed } from '@change-review/domain/events/stack-check-layers-failed.event';
import { StackCheckLeaseReleased } from '@change-review/domain/events/stack-check-lease-released.event';
import { StackCheckQueued } from '@change-review/domain/events/stack-check-queued.event';
import { StackCheckRedrafted } from '@change-review/domain/events/stack-check-redrafted.event';
import { StackCheckReservationDropped } from '@change-review/domain/events/stack-check-reservation-dropped.event';
import { StackCheckUnclaimed } from '@change-review/domain/events/stack-check-unclaimed.event';
import { StackChecked } from '@change-review/domain/events/stack-checked.event';
import { InvalidStackCheckError } from '@change-review/domain/exceptions/invalid-stack-check.error';
import { StackCheckNotLeasedError } from '@change-review/domain/exceptions/stack-check-not-leased.error';
import { STACK_CHECK_LIFECYCLE } from '@change-review/domain/lifecycles/stack-check.lifecycle';
import { assertOneOwner } from '@change-review/domain/services/stack-owner';
import { uncheckedFilesIn } from '@change-review/domain/services/unchecked-files';
import type { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import type { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import {
  RunnerAssignment,
  type RunnerHistory,
} from '@change-review/domain/value-objects/runner-assignment.vo';
import type { RunnerClaim } from '@change-review/domain/value-objects/runner-claim.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type {
  CheckEntry,
  CheckedStep,
  CheckOutcome,
  CheckStatusView,
  CheckStep,
  StackCheckStatus,
  StackSkip,
} from '@change-review/domain/value-objects/stack-check.vo';
import {
  checkStatusAt,
  contentLeftOut,
  provisionFailed,
  queueTimeout,
  secretRedacted,
  WHOLE_STEP,
} from '@change-review/domain/value-objects/stack-check.vo';
import type { LayerId } from '@change-review/domain/value-objects/stack-ids';
import { endOf } from '@shared-kernel/domain/end-of';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import type { ProvisionFailure } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import type { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { RunnerReservation } from '@shared-kernel/domain/value-objects/runner-reservation.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MAX_CHECK_OUTPUT = 16_000;

const MAX_REDRAFTS = 1;

export type StackCheckStage = StateOf<
  StackCheckStatus,
  {
    waiting: { assignment: RunnerAssignment };
    redrafting: { outcome: CheckOutcome<'checked'>; history: RunnerHistory };
    checked: { outcome: CheckOutcome<'checked'>; history: RunnerHistory };
    skipped: { outcome: CheckOutcome<'skipped'>; history: RunnerHistory };
  }
>;

type Waiting = Extract<StackCheckStage, { kind: 'waiting' }>;

export interface PlannedCheck {
  readonly steps: readonly CheckStep[];
  readonly layers: readonly LayerId[];
  /** The files whose content the runner could not send, so the check runs without it. */
  readonly leftOut: readonly string[];
}

const RUNLESS_OUTSIDE_TASK = 'comes from no run, yet belongs to no task';

const runlessOutsideTask = (owner: {
  readonly runId: RunId | null;
  readonly taskId: TaskId | null;
}): boolean => owner.runId === null && owner.taskId === null;

export class StackCheck extends EventRecorder {
  private constructor(
    readonly id: StackCheckId,
    readonly runId: RunId | null,
    readonly taskId: TaskId | null,
    readonly teamId: TeamId | null,
    readonly trial: boolean,
    readonly workspaceId: WorkspaceId,
    readonly request: CheckRequest,
    readonly stack: RepositoryStack,
    readonly stage: StackCheckStage,
    readonly entries: readonly CheckEntry[],
    readonly redraftCount: number,
    readonly waitingSince: Date,
    readonly version: number,
  ) {
    super();
  }

  static begin(input: {
    stackId: ChangeStackId;
    runId: RunId | null;
    taskId: TaskId | null;
    teamId: TeamId | null;
    trial: boolean;
    workspaceId: WorkspaceId;
    request: CheckRequest;
    stack: RepositoryStack;
    entries: readonly CheckEntry[];
    now: Date;
  }): StackCheck {
    assertOneOwner('change stack check', input);

    if (runlessOutsideTask(input)) {
      throw new InvalidStackCheckError(RUNLESS_OUTSIDE_TASK);
    }

    return StackCheck.waitingFor(
      StackCheckId.first(input.stackId),
      input,
      input.now,
    );
  }

  static beginFor(stack: ChangeStack, now: Date): StackCheck | null {
    if (!stack.request || stack.state !== 'ready') {
      return null;
    }

    const begun = StackCheck.begin({
      stackId: stack.id,
      runId: stack.runId,
      taskId: stack.taskId,
      teamId: stack.teamId,
      trial: stack.trial,
      workspaceId: stack.workspaceId,
      request: stack.request,
      stack: RepositoryStack.of(stack),
      entries: stack.entries(),
      now,
    });

    return stack.diff.redacted ? begun.skippedAsRedacted(now) : begun;
  }

  static rehydrate(input: {
    id: StackCheckId;
    runId: RunId | null;
    taskId: TaskId | null;
    teamId: TeamId | null;
    trial: boolean;
    workspaceId: WorkspaceId;
    request: CheckRequest;
    stack: RepositoryStack;
    stage: StackCheckStage;
    entries: readonly CheckEntry[];
    redraftCount: number;
    waitingSince: Date;
    version: number;
  }): StackCheck {
    assertOneOwner('change stack check', input);

    if (runlessOutsideTask(input)) {
      throw new InconsistentStateError(
        'change stack check',
        RUNLESS_OUTSIDE_TASK,
      );
    }
    if (!Number.isInteger(input.redraftCount) || input.redraftCount < 0) {
      throw new InconsistentStateError(
        'change stack check',
        `has been redrafted ${input.redraftCount} times`,
      );
    }
    if (input.id.recheck && (!input.trial || input.redraftCount > 0)) {
      throw new InconsistentStateError(
        'change stack check',
        'is a recheck only of a trial’s change, and never redrafts it',
      );
    }

    return new StackCheck(
      input.id,
      input.runId,
      input.taskId,
      input.teamId,
      input.trial,
      input.workspaceId,
      input.request,
      input.stack,
      input.stage,
      input.entries,
      input.redraftCount,
      input.waitingSince,
      input.version,
    );
  }

  private static waitingFor(
    id: StackCheckId,
    of: {
      readonly runId: RunId | null;
      readonly taskId: TaskId | null;
      readonly teamId: TeamId | null;
      readonly trial: boolean;
      readonly workspaceId: WorkspaceId;
      readonly request: CheckRequest;
      readonly stack: RepositoryStack;
      readonly entries: readonly CheckEntry[];
    },
    now: Date,
  ): StackCheck {
    const waiting = new StackCheck(
      id,
      of.runId,
      of.taskId,
      of.teamId,
      of.trial,
      of.workspaceId,
      of.request,
      of.stack,
      { kind: 'waiting', assignment: RunnerAssignment.none() },
      of.entries,
      0,
      now,
      0,
    );
    waiting.record(new StackCheckQueued(id, of.workspaceId));

    return waiting;
  }

  static latestOf(checks: readonly StackCheck[]): StackCheck | null {
    return checks.reduce<StackCheck | null>(
      (latest, each) =>
        !latest || each.id.laterRoundThan(latest.id) ? each : latest,
      null,
    );
  }

  get status(): StackCheckStatus {
    return this.stage.kind;
  }

  get outcome(): CheckOutcome | null {
    return this.stage.kind === 'waiting' ? null : this.stage.outcome;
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

  get stackId(): ChangeStackId {
    return this.id.stackId;
  }

  get recheck(): boolean {
    return this.id.recheck;
  }

  get recheckable(): boolean {
    return this.trial && !this.recheck && this.hasWholeResult;
  }

  rechecking(now: Date): StackCheck {
    if (!this.recheckable) {
      throw new InvalidStackCheckError(
        'runs again only once, on a trial’s change that its first check passed or failed',
      );
    }

    return StackCheck.waitingFor(
      StackCheckId.recheckOf(this.stackId),
      this,
      now,
    );
  }

  get hasWholeResult(): boolean {
    return this.stage.kind === 'checked' && Boolean(this.stage.outcome.whole);
  }

  get redrafting(): boolean {
    return this.stage.kind === 'redrafting';
  }

  statusAt(now: Date): CheckStatusView {
    return checkStatusAt(
      {
        status: this.status,
        waitingSince: this.waitingSince,
        lease: this.claim,
      },
      now,
    );
  }

  skippedAt(now: Date): StackSkip | null {
    return this.statusAt(now) === 'skipped'
      ? (this.outcome?.skip ?? queueTimeout())
      : null;
  }

  get wholeFailed(): boolean {
    return (
      this.outcome?.status === 'checked' && this.outcome.whole?.passed === false
    );
  }

  failedLayers(): readonly string[] {
    return this.outcome?.status === 'checked'
      ? this.outcome.layers
          .filter((checked) => !checked.passed)
          .map((checked) => checked.step)
      : [];
  }

  claimableAt(now: Date, by: RunnerId | null = null): boolean {
    return (
      this.stage.kind === 'waiting' &&
      this.statusAt(now) === 'waiting' &&
      this.stage.assignment.claimableAt(now, by)
    );
  }

  claimableBy(runner: RunnerId, offer: RunnerOffer, now: Date): boolean {
    return (
      this.claimableAt(now, runner) && this.request.placement.matches(offer)
    );
  }

  claimedFor(runner: RunnerId, offer: RunnerOffer, now: Date): StackCheck {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !this.claimableAt(now, runner)) {
      throw new InvalidStackCheckError(
        'is not waiting for a runner to claim it',
      );
    }
    if (!this.request.placement.matches(offer)) {
      throw new InvalidStackCheckError(
        'needs runner labels that this runner does not have',
      );
    }

    const claimed = this.with({
      stage: { ...stage, assignment: stage.assignment.claimedBy(runner, now) },
    });

    if (!stage.assignment.isReservedFor(runner)) {
      claimed.recordReservationDropped(stage.assignment.reservation);
    }

    // The lease it had before ran out. A runner that takes the work again works on.
    const { claimedBy } = stage.assignment.claim;

    if (claimedBy && !claimedBy.equals(runner)) {
      claimed.record(new StackCheckLeaseReleased(this.id, claimedBy));
    }

    return claimed;
  }

  unclaimedBy(runner: RunnerId, now: Date): StackCheck {
    const stage = this.checkedBy(runner, now);
    const unclaimed = this.with({
      stage: { ...stage, assignment: stage.assignment.unclaimed() },
    });
    unclaimed.record(new StackCheckUnclaimed(this.id, this.workspaceId));

    return unclaimed;
  }

  renewedFor(runner: RunnerId, now: Date): StackCheck {
    this.assertCheckable(now, 'keep being checked');
    const stage = this.checkedBy(runner, now);

    return this.with({
      stage: { ...stage, assignment: stage.assignment.renewed(now) },
    });
  }

  beingCheckedBy(runner: RunnerId, now: Date): boolean {
    return this.assignment.isLeasedBy(runner, now);
  }

  checkableAt(now: Date): boolean {
    return this.status === 'waiting' && this.statusAt(now) === 'waiting';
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
    return this.checkableAt(now) && this.assignment.provisionableAt(now);
  }

  reservedFor(runner: RunnerId, pool: PoolId, now: Date): StackCheck {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !this.provisionableAt(now)) {
      throw new InvalidStackCheckError(
        'cannot be reserved for a runner to be provisioned while it is not waiting for one',
      );
    }

    return this.with({
      stage: {
        ...stage,
        assignment: stage.assignment.reservedFor(runner, pool, now),
      },
    });
  }

  unreservedFor(runner: RunnerId): StackCheck {
    const { stage } = this;

    return stage.kind === 'waiting' && stage.assignment.isReservedFor(runner)
      ? this.droppingReservation(stage)
      : this;
  }

  provisionFailed(
    runner: RunnerId,
    failure: ProvisionFailure,
    now: Date,
  ): StackCheck {
    const { stage } = this;

    if (
      stage.kind !== 'waiting' ||
      !stage.assignment.takesProvisionFailureFrom(runner, now)
    ) {
      return this;
    }

    if (!this.checkableAt(now)) {
      return this.unreservedFor(runner);
    }

    const assignment = stage.assignment.provisionFailedAt(failure, now);
    const failed = this.with({ stage: { ...stage, assignment } });
    failed.recordReservationDropped(stage.assignment.reservation);

    const { provisioning } = assignment;

    if (!provisioning.exhausted) {
      return failed;
    }

    return failed.skipped(
      'skip',
      assignment.claim.claimedBy,
      {
        status: 'skipped',
        skip: provisionFailed(failure, provisioning.attempts),
        whole: null,
        layers: [],
        checkedAt: now,
      },
      assignment.history,
      now,
    );
  }

  waitExpiredAt(now: Date): boolean {
    return this.status === 'waiting' && this.statusAt(now) === 'skipped';
  }

  expireWait(now: Date): StackCheck {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !this.waitExpiredAt(now)) {
      throw new InvalidStackCheckError(
        'has not waited past its limit, so nobody failed to check it yet',
      );
    }

    return this.droppingReservation(stage).skipped(
      'expire',
      stage.assignment.claim.claimedBy,
      {
        status: 'skipped',
        skip: queueTimeout(),
        whole: null,
        layers: [],
        checkedAt: now,
      },
      stage.assignment.history,
      now,
    );
  }

  delete(): StackCheck {
    const { stage } = this;

    if (stage.kind !== 'waiting') {
      return this;
    }

    const deleted = this.droppingReservation(stage);
    const { claimedBy } = stage.assignment.claim;

    if (!claimedBy) {
      return deleted;
    }

    const released = deleted.with({
      stage: {
        ...stage,
        assignment: stage.assignment.withoutReservation().released(),
      },
    });
    released.record(new LeasedStackCheckDeleted(this.id, claimedBy));

    return released;
  }

  plannedFrom(stack: ChangeStack): PlannedCheck {
    if (!stack.id.equals(this.stackId)) {
      throw new InvalidStackCheckError('is planned only from its own stack');
    }

    return {
      steps: stack.checkSteps(this.entries),
      layers: stack.layers(),
      leftOut: uncheckedFilesIn(stack.diff).contents,
    };
  }

  recordResult(
    by: RunnerId,
    planned: PlannedCheck,
    steps: readonly CheckedStep[],
    now: Date,
  ): StackCheck {
    this.assertCheckable(now, 'take what a check found');
    const stage = this.checkedBy(by, now);

    const known = new Set(planned.steps.map((step) => step.id));
    const problems = steps
      .filter((step) => !known.has(step.step))
      .map((step) => `checks ${step.step}, which is not a step of this stack`);
    const whole = steps.find((step) => step.step === WHOLE_STEP);

    if (!whole) {
      problems.push('checks nothing without checking the whole change');
    }
    if (problems.length > 0 || !whole) {
      throw new InvalidStackCheckError(problems.join('; '));
    }

    if (!whole.passed && planned.leftOut.length > 0) {
      return this.skip(by, contentLeftOut(planned.leftOut), now);
    }

    const trimmed = (step: CheckedStep): CheckedStep => ({
      ...step,
      output: endOf(step.output, MAX_CHECK_OUTPUT),
      durationMs: Math.max(0, Math.round(step.durationMs)),
    });
    const reported = new Map(steps.map((step) => [step.step, trimmed(step)]));
    const layers = whole.passed
      ? planned.layers.flatMap((layer): CheckedStep[] => {
          const result = known.has(layer)
            ? reported.get(layer)
            : reported.get(WHOLE_STEP);
          return result ? [{ ...result, step: layer }] : [];
        })
      : [];

    return this.checked(
      by,
      {
        status: 'checked',
        skip: null,
        whole: trimmed(whole),
        layers,
        checkedAt: now,
      },
      stage.assignment.history,
      now,
    );
  }

  skip(by: RunnerId, reason: StackSkip, now: Date): StackCheck {
    this.assertCheckable(now, 'take what a check found');
    const stage = this.checkedBy(by, now);

    return this.skipped(
      'skip',
      by,
      {
        status: 'skipped',
        skip: reason,
        whole: null,
        layers: [],
        checkedAt: now,
      },
      stage.assignment.history,
      now,
    );
  }

  private skippedAsRedacted(now: Date): StackCheck {
    return this.skipped(
      'skip',
      null,
      {
        status: 'skipped',
        skip: secretRedacted(),
        whole: null,
        layers: [],
        checkedAt: now,
      },
      this.assignment.history,
      now,
    );
  }

  redrafted(entries: readonly CheckEntry[], now: Date): StackCheck {
    const redrafted = this.with({
      stage: {
        kind: STACK_CHECK_LIFECYCLE.next(
          'takeRedraft',
          this.status,
          () =>
            new InvalidStackCheckError(
              `cannot take redrafted layers while it is ${this.status}`,
            ),
        ),
        assignment: this.assignment.restarted(),
      },
      entries,
      redraftCount: this.redraftCount + 1,
      waitingSince: now,
    });
    redrafted.record(new StackCheckRedrafted(this.id, this.workspaceId));

    return redrafted;
  }

  retainCheckedLayers(now: Date): StackCheck {
    const { stage } = this;

    if (stage.kind !== 'redrafting') {
      throw new InvalidStackCheckError(
        `cannot retain its layers while it is ${stage.kind}`,
      );
    }

    const checked = this.with({
      stage: {
        ...stage,
        kind: STACK_CHECK_LIFECYCLE.next('retainLayers', stage.kind),
      },
    });
    checked.record(
      new StackChecked(
        this.id,
        this.runId,
        this.taskId,
        this.workspaceId,
        stage.outcome.whole?.passed ?? null,
        this.trial,
        this.stack,
        now,
        null,
      ),
    );

    return checked;
  }

  private droppingReservation(stage: Waiting): StackCheck {
    const { reservation } = stage.assignment;

    if (!reservation) {
      return this;
    }

    const dropped = this.with({
      stage: { ...stage, assignment: stage.assignment.withoutReservation() },
    });
    dropped.recordReservationDropped(reservation);

    return dropped;
  }

  private recordReservationDropped(
    reservation: RunnerReservation | null,
  ): void {
    if (reservation) {
      this.record(
        new StackCheckReservationDropped(
          this.id,
          this.workspaceId,
          reservation.runner,
        ),
      );
    }
  }

  private checked(
    by: RunnerId,
    outcome: CheckOutcome<'checked'>,
    history: RunnerHistory,
    now: Date,
  ): StackCheck {
    const redraft =
      outcome.whole?.passed === true &&
      outcome.layers.some((layer) => !layer.passed) &&
      !this.recheck &&
      !this.trial &&
      this.redraftCount < MAX_REDRAFTS;

    const completed = this.with({
      stage: {
        kind: STACK_CHECK_LIFECYCLE.next(
          redraft ? 'failLayers' : 'check',
          this.status,
        ),
        outcome,
        history,
      },
      waitingSince: now,
    });

    completed.record(
      redraft
        ? new StackCheckLayersFailed(this.id, this.runId, by)
        : this.checkedEvent(outcome.whole?.passed ?? null, by, now),
    );

    return completed;
  }

  private skipped(
    event: 'skip' | 'expire',
    by: RunnerId | null,
    outcome: CheckOutcome<'skipped'>,
    history: RunnerHistory,
    now: Date,
  ): StackCheck {
    const completed = this.with({
      stage: {
        kind: STACK_CHECK_LIFECYCLE.next(event, this.status),
        outcome,
        history,
      },
      waitingSince: now,
    });

    completed.record(this.checkedEvent(null, by, now));

    return completed;
  }

  private checkedEvent(
    passed: boolean | null,
    by: RunnerId | null,
    now: Date,
  ): StackChecked {
    return new StackChecked(
      this.id,
      this.runId,
      this.taskId,
      this.workspaceId,
      passed,
      this.trial,
      this.stack,
      now,
      by,
    );
  }

  private assertCheckable(now: Date, to: string): void {
    if (!this.checkableAt(now)) {
      throw new InvalidStackCheckError(
        `cannot ${to} while it is ${this.statusAt(now)}`,
      );
    }
  }

  private checkedBy(runner: RunnerId, now: Date): Waiting {
    const { stage } = this;

    if (stage.kind !== 'waiting' || !stage.assignment.isLeasedBy(runner, now)) {
      throw new StackCheckNotLeasedError(this.id);
    }

    return stage;
  }

  private with(change: {
    stage?: StackCheckStage;
    entries?: readonly CheckEntry[];
    redraftCount?: number;
    waitingSince?: Date;
  }): StackCheck {
    const next = new StackCheck(
      this.id,
      this.runId,
      this.taskId,
      this.teamId,
      this.trial,
      this.workspaceId,
      this.request,
      this.stack,
      change.stage ?? this.stage,
      change.entries ?? this.entries,
      change.redraftCount ?? this.redraftCount,
      change.waitingSince ?? this.waitingSince,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
