import { RunAskedAPerson } from '@runs/domain/events/run-asked-a-person.event';
import { RunBriefed } from '@runs/domain/events/run-briefed.event';
import { RunCancelled } from '@runs/domain/events/run-cancelled.event';
import { RunClaimed } from '@runs/domain/events/run-claimed.event';
import { RunCredentialRejected } from '@runs/domain/events/run-credential-rejected.event';
import { RunEnded, type RunEnding } from '@runs/domain/events/run-ended.event';
import { RunExhausted } from '@runs/domain/events/run-exhausted.event';
import { RunLeaseExpired } from '@runs/domain/events/run-lease-expired.event';
import { RunPaused } from '@runs/domain/events/run-paused.event';
import { RunProvisionFailed } from '@runs/domain/events/run-provision-failed.event';
import { RunQueued } from '@runs/domain/events/run-queued.event';
import { RunRequeued } from '@runs/domain/events/run-requeued.event';
import { RunReservationDropped } from '@runs/domain/events/run-reservation-dropped.event';
import { RunReserved } from '@runs/domain/events/run-reserved.event';
import { RunResumed } from '@runs/domain/events/run-resumed.event';
import { RunSecretsNotAllowed } from '@runs/domain/events/run-secrets-not-allowed.event';
import { RunStartHooksSkipped } from '@runs/domain/events/run-start-hooks-skipped.event';
import { RunStarted } from '@runs/domain/events/run-started.event';
import { RunStartingPointRecorded } from '@runs/domain/events/run-starting-point-recorded.event';
import { RunStopRequested } from '@runs/domain/events/run-stop-requested.event';
import { RunSuspended } from '@runs/domain/events/run-suspended.event';
import { RunUnclaimed } from '@runs/domain/events/run-unclaimed.event';
import { RunUnfetched } from '@runs/domain/events/run-unfetched.event';
import { RunUsageLimited } from '@runs/domain/events/run-usage-limited.event';
import { InvalidRunOrderError } from '@runs/domain/exceptions/invalid-run-order.error';
import { InvalidRunSpecError } from '@runs/domain/exceptions/invalid-run-spec.error';
import { InvalidRunTransitionError } from '@runs/domain/exceptions/invalid-run-transition.error';
import { InvalidStartingPointError } from '@runs/domain/exceptions/invalid-starting-point.error';
import { RunActsOnlyOnItselfError } from '@runs/domain/exceptions/run-acts-only-on-itself.error';
import { RunAttemptOverError } from '@runs/domain/exceptions/run-attempt-over.error';
import { RunOrderConflictError } from '@runs/domain/exceptions/run-order-conflict.error';
import {
  endEventOf,
  RUN_LIFECYCLE,
} from '@runs/domain/lifecycles/run.lifecycle';
import type {
  ArchiveLocation,
  KeptStore,
} from '@runs/domain/value-objects/archive-location.vo';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RequeueCount } from '@runs/domain/value-objects/requeue-count.vo';
import type { RestoredArchive } from '@runs/domain/value-objects/restored-archive.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import type {
  BriefingSection,
  SkippedHook,
} from '@runs/domain/value-objects/run-briefing.vo';
import { RunExtensions } from '@runs/domain/value-objects/run-extensions.vo';
import { RunFailure } from '@runs/domain/value-objects/run-failure.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import type { RunPolicy } from '@runs/domain/value-objects/run-policy.vo';
import { RunPriority } from '@runs/domain/value-objects/run-priority.vo';
import type { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import {
  actsBeyondItselfIn,
  type RunCheckout,
  NO_TOOL_CHANGE,
  type RunSandboxVariable,
  type RunToolChange,
  type RunSpec,
} from '@runs/domain/value-objects/run-spec.vo';
import {
  isActive,
  NOTHING_SO_FAR,
  type RunStage,
  type RunState,
  soFarIn,
  TERMINAL_RUN_STATES,
} from '@runs/domain/value-objects/run-state';
import { RunTags } from '@runs/domain/value-objects/run-tags.vo';
import { RunTurn } from '@runs/domain/value-objects/run-turn.vo';
import { isProvisionableAt } from '@runs/domain/value-objects/run-waiting';
import type { RunnerSource } from '@runs/domain/value-objects/runner-source.vo';
import {
  type ReportedStart,
  StartingPoint,
} from '@runs/domain/value-objects/starting-point.vo';
import type { StoreSource } from '@runs/domain/value-objects/store-source';
import { TimeSpent } from '@runs/domain/value-objects/time-spent.vo';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import type { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import type {
  RunWorkingCopy,
  WorkingCopyKey,
} from '@runs/domain/value-objects/working-copy-key.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { ProvisionFailure } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { RunnerReservation } from '@shared-kernel/domain/value-objects/runner-reservation.vo';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const LEASE_DURATION_MS = 60_000;

export interface RunStart {
  readonly restored: RestoredArchive | null;
  readonly checkouts: readonly CheckoutHead[];
}

const LOST = RunFailure.of('runner-lost').retry;

// What a run says when it leaves its runner to wait on the queue.
const LEFT_TO_WAIT = {
  'usage-limited': RunUsageLimited,
  'credential-rejected': RunCredentialRejected,
  'secrets-not-allowed': RunSecretsNotAllowed,
} as const;

const endingIn = (outcome: RunOutcome): RunState =>
  RUN_LIFECYCLE.transitions[endEventOf(outcome)].to;

type ClaimedStage = Extract<RunStage, { readonly kind: 'claimed' }>;

type SuspendedStage = Extract<RunStage, { readonly kind: 'suspended' }>;

export interface RunClaimer {
  readonly runner: RunnerId;
  readonly workspaceId: WorkspaceId;
  // Null when the pool or trust of the runner is gone.
  readonly source: RunnerSource | null;
}

type StateWhenCancelled = 'queued' | 'claimed' | 'suspended' | 'ended';

export interface CancelledRun {
  readonly run: Run;
  readonly was: StateWhenCancelled;
  readonly started: boolean;
}

export type QueuedCancellation =
  | {
      readonly run: Run;
      readonly outcome: 'cancelled';
      readonly started: boolean;
    }
  | { readonly run: Run; readonly outcome: 'claimed' | 'ended' };

export interface RunOrdered {
  readonly requester: RunRequester;
  readonly policy: RunPolicy;
  readonly workingCopy: RunWorkingCopy | null;
  readonly restore: WorkingCopyArchiveId | null;
  readonly extensions: RunExtensions;
  readonly tags: RunTags;
  readonly line: LineId | null;
  readonly lineFingerprint: WarmFingerprint | null;
  readonly storeFollows: StoreSource | null;
}

interface RestoreCandidate {
  readonly id: WorkingCopyArchiveId;
  readonly workingCopyKey: WorkingCopyKey;
  readonly completedAt: Date | null;
  isAvailableIn(workspaceId: WorkspaceId): boolean;
}

type RestoreSource =
  | { readonly archive: WorkingCopyArchiveId }
  | { readonly newestOf: WorkingCopyKey };

const orderProblem = (
  ordered: RunOrdered,
  spec: RunSpec,
  placement: RunnerPlacement,
): string | null => {
  const { requester, policy, workingCopy } = ordered;

  if (ordered.lineFingerprint && !ordered.line) {
    return 'fingerprints a line it names no line for';
  }

  if (ordered.storeFollows === 'line' && !ordered.line) {
    return 'takes its store from a line it names no line for';
  }

  if (ordered.storeFollows && ordered.restore) {
    return 'restores a fixed archive, so its store cannot follow a line or the workspace';
  }

  if (ordered.storeFollows && placement.workingCopies.isAny) {
    return `takes its store from the ${ordered.storeFollows}, yet keeps its working copy in any store`;
  }

  if (workingCopy && !workingCopy.key.owner.equals(requester.owner)) {
    return `names working copy ${workingCopy.key.value}, which belongs to another requester than ${requester.owner.value}`;
  }

  const beyond = policy.actsBeyondItself
    ? null
    : actsBeyondItselfIn(spec.value);

  return nonEmpty(beyond) ? `acts only on itself, yet ${beyond}` : null;
};

export class Run extends EventRecorder {
  private constructor(
    readonly id: RunId,
    readonly workspaceId: WorkspaceId,
    readonly harness: HarnessId,
    readonly priority: RunPriority,
    readonly ordered: RunOrdered,
    readonly spec: RunSpec,
    readonly placement: RunnerPlacement,
    readonly stage: RunStage,
    readonly attempt: RunAttempt,
    readonly provisioning: Provisioning,
    readonly requeueCount: RequeueCount,
    readonly suspendedAttempts: readonly RunAttempt[],
    // Attempts whose runner could not fetch from GitHub, each tried again after a wait (R11-P3-1).
    readonly unfetchedAttempts: readonly RunAttempt[],
    // Attempts that met the model account's usage limit or whose credential the provider rejected, each run again once its harness's hold lifted (R11-P3-4, R11-P3-14).
    readonly heldAttempts: readonly RunAttempt[],
    // Attempts whose agent ran past its time limit, each run again after (R11 outside-cause).
    readonly timedOutAttempts: readonly RunAttempt[],
    // Attempts that a person's retry let through and that met the hold again; they cost the run nothing (R11-P3-91).
    readonly retryProbeAttempts: readonly RunAttempt[],
    readonly startedFrom: StartingPoint | null,
    readonly askedAPerson: boolean,
    readonly version: number,
    readonly orderFingerprint: string | null,
    readonly queuedAt: Date,
    readonly createdAt: Date,
    readonly endHeads: readonly CheckoutHead[],
    // The attempt that reported them: a later attempt that reports none keeps them.
    readonly endHeadsAttempt: number | null,
    readonly spent: TimeSpent,
    // The pool or trust of the runner that claimed the run last.
    readonly ranOn: RunnerSource | null,
  ) {
    super();
  }

  static enqueue(input: {
    id: RunId;
    workspaceId: WorkspaceId;
    harness: HarnessId;
    priority?: RunPriority;
    requester: RunRequester;
    policy: RunPolicy;
    workingCopy?: RunWorkingCopy | null;
    restore?: WorkingCopyArchiveId | null;
    extensions?: RunExtensions;
    tags?: RunTags;
    line?: LineId | null;
    storeFollows?: StoreSource | null;
    spec: RunSpec;
    placement?: RunnerPlacement;
    orderFingerprint?: string | null;
    refusal?: readonly { readonly description: string }[] | null;
    now: Date;
  }): Run {
    const placement = input.placement ?? RunnerPlacement.anywhere();
    const ordered = Run.orderedFrom({
      ...input,
      lineFingerprint: Run.lineFingerprintOf(
        input.line ?? null,
        input.spec,
        placement,
      ),
    });
    const problem = orderProblem(ordered, input.spec, placement);

    if (nonEmpty(problem)) {
      throw new InvalidRunOrderError(problem);
    }

    const queued = new Run(
      input.id,
      input.workspaceId,
      input.harness,
      input.priority ?? RunPriority.normal,
      ordered,
      input.spec,
      placement,
      { kind: 'queued', reservation: null },
      RunAttempt.first(input.id),
      Provisioning.none(),
      RequeueCount.none(),
      [],
      [],
      [],
      [],
      [],
      null,
      false,
      0,
      input.orderFingerprint ?? null,
      input.now,
      input.now,
      [],
      null,
      TimeSpent.none(),
      null,
    );

    if (input.refusal) {
      return queued.refused(RunOutcome.refused(input.refusal), input.now);
    }

    queued.record(new RunQueued(input.id, input.workspaceId));

    return queued;
  }

  private static lineFingerprintOf(
    line: LineId | null,
    spec: RunSpec,
    placement: RunnerPlacement,
  ): WarmFingerprint | null {
    const checkouts = spec.warmCheckouts;

    return line && checkouts
      ? WarmFingerprint.ofSetup({ checkouts, placement })
      : null;
  }

  keepingWorkingCopiesIn(workingCopies: WorkingCopyRequirement): Run {
    if (!this.movesWithItsStore) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is ${this.state}, has started before, or keeps the store it was ordered with. It cannot move to another store.`,
      );
    }
    if (workingCopies.isAny) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} follows a store, so it needs a store, not any.`,
      );
    }
    if (workingCopies.equals(this.placement.workingCopies)) {
      return this;
    }

    const placement = this.placement.keeping(workingCopies);
    const reserved = this.reservation;
    const moved = this.with({
      placement,
      ordered: {
        ...this.ordered,
        lineFingerprint: Run.lineFingerprintOf(
          this.ordered.line,
          this.spec,
          placement,
        ),
      },
      stage: this.unreservedStage(),
    });

    if (reserved) {
      moved.recordReservationDropped(reserved.runner);
    }

    return moved;
  }

  /** A queued run wears the harness keys its workspace holds as a runner is found for it, as a run ordered then would, so a run that waited on the queue while the workspace took or dropped a key, or went back on it, is placed and keyed for the keys held now. A run reserved for a runner keeps the keys it was reserved with (R11-P2-129). */
  wearingHarnessKeys(keys: readonly SecretName[]): Run {
    if (this.state !== 'queued' || this.reservation !== null) {
      return this;
    }

    const spec = Run.keyed(this.spec, keys);

    return spec === this.spec ? this : this.with({ spec });
  }

  private unreservedStage(): RunStage {
    const { stage } = this;

    return stage.kind === 'queued' ? { ...stage, reservation: null } : stage;
  }

  reordered(fingerprint: string): Run {
    if (this.orderFingerprint !== fingerprint) {
      throw new RunOrderConflictError(this.id.value);
    }

    return this;
  }

  private static orderedFrom(input: {
    requester: RunRequester;
    policy: RunPolicy;
    workingCopy?: RunWorkingCopy | null;
    restore?: WorkingCopyArchiveId | null;
    extensions?: RunExtensions;
    tags?: RunTags;
    line?: LineId | null;
    lineFingerprint?: WarmFingerprint | null;
    storeFollows?: StoreSource | null;
  }): RunOrdered {
    return {
      requester: input.requester,
      policy: input.policy,
      workingCopy: input.workingCopy ?? null,
      restore: input.restore ?? null,
      extensions: input.extensions ?? RunExtensions.none(),
      tags: input.tags ?? RunTags.none(),
      line: input.line ?? null,
      lineFingerprint: input.lineFingerprint ?? null,
      storeFollows: input.storeFollows ?? null,
    };
  }

  static rehydrate(input: {
    id: RunId;
    workspaceId: WorkspaceId;
    harness: HarnessId;
    priority: RunPriority;
    requester: RunRequester;
    policy: RunPolicy;
    workingCopy?: RunWorkingCopy | null;
    restore?: WorkingCopyArchiveId | null;
    extensions?: RunExtensions;
    tags?: RunTags;
    line?: LineId | null;
    lineFingerprint?: WarmFingerprint | null;
    storeFollows?: StoreSource | null;
    spec: RunSpec;
    placement?: RunnerPlacement;
    stage: RunStage;
    attempt: number;
    provisioning: Provisioning;
    requeueCount?: RequeueCount;
    suspendedAttempts?: readonly number[];
    unfetchedAttempts?: readonly number[];
    heldAttempts?: readonly number[];
    timedOutAttempts?: readonly number[];
    retryProbeAttempts?: readonly number[];
    startedFrom?: StartingPoint | null;
    askedAPerson?: boolean;
    version: number;
    orderFingerprint?: string | null;
    queuedAt: Date;
    createdAt: Date;
    endHeads?: readonly CheckoutHead[];
    endHeadsAttempt?: number | null;
    spent: TimeSpent;
    ranOn?: RunnerSource | null;
  }): Run {
    const ordered = Run.orderedFrom(input);

    Run.guardReconstituted({ ...input, ordered });
    Run.guardSpent(soFarIn(input.stage).started?.at ?? null, input.spent);

    return new Run(
      input.id,
      input.workspaceId,
      input.harness,
      input.priority,
      ordered,
      input.spec,
      input.placement ?? RunnerPlacement.anywhere(),
      input.stage,
      RunAttempt.of(input.id, input.attempt),
      input.provisioning,
      input.requeueCount ?? RequeueCount.none(),
      (input.suspendedAttempts ?? []).map((each) =>
        RunAttempt.of(input.id, each),
      ),
      (input.unfetchedAttempts ?? []).map((each) =>
        RunAttempt.of(input.id, each),
      ),
      (input.heldAttempts ?? []).map((each) => RunAttempt.of(input.id, each)),
      (input.timedOutAttempts ?? []).map((each) =>
        RunAttempt.of(input.id, each),
      ),
      (input.retryProbeAttempts ?? []).map((each) =>
        RunAttempt.of(input.id, each),
      ),
      input.startedFrom ?? null,
      input.askedAPerson ?? false,
      input.version,
      input.orderFingerprint ?? null,
      input.queuedAt,
      input.createdAt,
      input.endHeads ?? [],
      input.endHeadsAttempt ?? null,
      input.spent,
      input.ranOn ?? null,
    );
  }

  private static guardSpent(startedAt: Date | null, spent: TimeSpent): void {
    const first = spent.firstStartedAt;

    if (
      startedAt &&
      (first === null || first.getTime() > startedAt.getTime())
    ) {
      throw new InconsistentStateError(
        'run',
        'started before it first started',
      );
    }
  }

  private static guardReconstituted(input: {
    stage: RunStage;
    attempt: number;
    ordered: RunOrdered;
    spec: RunSpec;
    placement?: RunnerPlacement;
    startedFrom?: StartingPoint | null;
    askedAPerson?: boolean;
    endHeads?: readonly CheckoutHead[];
    version: number;
  }): void {
    const { stage } = input;

    if (!Number.isInteger(input.attempt) || input.attempt < 1) {
      throw new InconsistentStateError('run', 'has no attempt to its name');
    }
    if (!Number.isInteger(input.version) || input.version < 0) {
      throw new InconsistentStateError('run', `has version ${input.version}`);
    }
    if (
      (stage.kind === 'completed' ||
        stage.kind === 'failed' ||
        stage.kind === 'cancelled') &&
      endingIn(stage.outcome) !== stage.kind
    ) {
      throw new InconsistentStateError(
        'run',
        `is ${stage.kind} without an outcome that ends it so`,
      );
    }
    if (
      stage.kind === 'suspended' &&
      (!stage.outcome.handsOver || !input.ordered.policy.holdsTurn)
    ) {
      throw new InconsistentStateError(
        'run',
        'is suspended without a hand-over its requester takes',
      );
    }
    if (
      (input.endHeads?.length ?? 0) > 0 &&
      (stage.kind === 'queued' || stage.kind === 'claimed') &&
      input.attempt === 1
    ) {
      throw new InconsistentStateError(
        'run',
        `is ${stage.kind} on its first attempt yet has the heads its workspace ended at`,
      );
    }
    const problem = orderProblem(
      input.ordered,
      input.spec,
      input.placement ?? RunnerPlacement.anywhere(),
    );

    if (nonEmpty(problem)) {
      throw new InconsistentStateError('run', problem);
    }
    if (input.askedAPerson && input.ordered.policy.asks !== 'recorded') {
      throw new InconsistentStateError(
        'run',
        'recorded that it asked a person though its requester takes its asks',
      );
    }
    if (input.startedFrom && !input.spec.reportsStartingPoint) {
      throw new InconsistentStateError(
        'run',
        'started from somewhere though it reports no starting point',
      );
    }
    if (input.startedFrom && input.startedFrom.attempt > input.attempt) {
      throw new InconsistentStateError(
        'run',
        'started from somewhere on an attempt it has not made yet',
      );
    }
  }

  get state(): RunState {
    return this.stage.kind;
  }

  get claimedBy(): RunnerId | null {
    const { stage } = this;

    return stage.kind === 'queued' || stage.kind === 'suspended'
      ? null
      : stage.by;
  }

  get leaseExpiresAt(): Date | null {
    return this.stage.kind === 'claimed' ? this.stage.leaseExpiresAt : null;
  }

  get outcome(): RunOutcome | null {
    const { stage } = this;

    return stage.kind === 'queued' || stage.kind === 'claimed'
      ? null
      : stage.outcome;
  }

  get endedAt(): Date | null {
    const { stage } = this;

    return stage.kind === 'completed' ||
      stage.kind === 'failed' ||
      stage.kind === 'cancelled'
      ? stage.endedAt
      : null;
  }

  get reservation(): RunnerReservation | null {
    return this.stage.kind === 'queued' ? this.stage.reservation : null;
  }

  get turn(): RunTurn | null {
    return this.stage.kind === 'suspended' ? this.stage.turn : null;
  }

  get ranIn(): RunnerImage | null {
    return soFarIn(this.stage).started?.ranIn ?? null;
  }

  get startedAt(): Date | null {
    return soFarIn(this.stage).started?.at ?? null;
  }

  get stopRequestedAt(): Date | null {
    return soFarIn(this.stage).stopRequestedAt;
  }

  get requester(): RunRequester {
    return this.ordered.requester;
  }

  get policy(): RunPolicy {
    return this.ordered.policy;
  }

  get team(): TeamId | null {
    return this.ordered.requester.team;
  }

  get workingCopy(): RunWorkingCopy | null {
    return this.ordered.workingCopy;
  }

  get restore(): WorkingCopyArchiveId | null {
    return this.ordered.restore;
  }

  get extensions(): RunExtensions {
    return this.ordered.extensions;
  }

  get tags(): RunTags {
    return this.ordered.tags;
  }

  get line(): LineId | null {
    return this.ordered.line;
  }

  get storeFollows(): StoreSource | null {
    return this.ordered.storeFollows;
  }

  get movesWithItsStore(): boolean {
    return (
      this.stage.kind === 'queued' &&
      this.ordered.storeFollows !== null &&
      this.spent.firstStartedAt === null
    );
  }

  get lineFingerprint(): WarmFingerprint | null {
    return this.ordered.lineFingerprint;
  }

  get workingCopyKey(): WorkingCopyKey | null {
    return this.ordered.workingCopy?.key ?? null;
  }

  /** Whether the run restores the working copy of its key but may archive none for a later run. */
  get restoreOnly(): boolean {
    return this.workingCopyKey !== null && !this.policy.actsBeyondItself;
  }

  get sandboxIsRejoinable(): boolean {
    return this.ordered.workingCopy?.rejoinable ?? false;
  }

  get restoresFrom(): RestoreSource | null {
    if (this.ordered.restore) {
      return { archive: this.ordered.restore };
    }

    const workingCopy = this.ordered.workingCopy;

    return workingCopy?.restoresWhen(this.spec.continuesASession)
      ? { newestOf: workingCopy.key }
      : null;
  }

  archiveToRestore<A extends RestoreCandidate>(
    candidates: readonly A[],
  ): A | null {
    const source = this.restoresFrom;

    if (!source) {
      return null;
    }

    const available = candidates.filter((each) =>
      each.isAvailableIn(this.workspaceId),
    );

    if ('archive' in source) {
      return available.find((each) => each.id.equals(source.archive)) ?? null;
    }

    return (
      available
        .filter((each) => each.workingCopyKey.equals(source.newestOf))
        .sort(
          (a, b) =>
            (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0),
        )[0] ?? null
    );
  }

  // A run that starts no session of its own rebases: it starts from the store's current base, not from a working copy
  // that descends from an earlier base. A run that restores one named archive, such as a replay, keeps that archive.
  rebases(
    archive: { readonly location: ArchiveLocation },
    kept: KeptStore | null,
  ): boolean {
    const source = this.restoresFrom;
    const { location } = archive;

    return (
      source !== null &&
      'newestOf' in source &&
      !this.spec.continuesASession &&
      kept !== null &&
      kept.base !== null &&
      location.kind === 'snapshot' &&
      location.isIn(kept.store) &&
      !location.descendsFrom(kept.base)
    );
  }

  restored(archive: RestoredArchive): boolean {
    const source = this.restoresFrom;

    if (!source || !archive.workspaceId.equals(this.workspaceId)) {
      return false;
    }

    return 'archive' in source
      ? archive.id.equals(source.archive)
      : archive.workingCopyKey.equals(source.newestOf);
  }

  claim(claimer: RunClaimer, now: Date): Run {
    const by = claimer.runner;
    const { stage } = this;

    if (!claimer.workspaceId.equals(this.workspaceId)) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is queued in another workspace than its claimant's.`,
      );
    }
    if (stage.kind !== 'queued') {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is ${this.state}. It cannot be claimed.`,
      );
    }
    if (!this.claimableAt(now)) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} waits before a runner can claim it again.`,
      );
    }
    if (this.isReservedAt(now) && !stage.reservation?.isFor(by)) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is waiting for the runner provisioned for it.`,
      );
    }

    const claimed = this.with({
      stage: {
        kind: RUN_LIFECYCLE.next('claim', stage.kind),
        by,
        leaseExpiresAt: this.leaseFrom(now),
        ...NOTHING_SO_FAR,
      },
      // A runner whose pool or trust is gone does not erase where the run ran before.
      ranOn: claimer.source ?? this.ranOn,
    });

    if (stage.reservation && !stage.reservation.isFor(by)) {
      claimed.recordReservationDropped(stage.reservation.runner);
    }

    claimed.record(new RunClaimed(this.id, this.workspaceId, by));

    return claimed;
  }

  provisionFailureFor(
    runner: RunnerId,
    harnesses: readonly HarnessId[],
  ): ProvisionFailure | null {
    if (
      this.state !== 'queued' ||
      !this.reservation?.isFor(runner) ||
      harnesses.some((each) => each.equals(this.harness))
    ) {
      return null;
    }

    return ProvisionFailure.harnessMissing(this.harness.value);
  }

  isReservedAt(now: Date): boolean {
    return this.reservation?.isActiveAt(now) ?? false;
  }

  reservationExpiredAt(now: Date): boolean {
    return (
      this.state === 'queued' &&
      this.reservation !== null &&
      !this.reservation.isActiveAt(now)
    );
  }

  provisionableAt(now: Date, withEgress = false): boolean {
    return isProvisionableAt(
      {
        state: this.state,
        claimableFrom: this.requeueCount.claimableFrom,
        reserved: this.reservation !== null,
        provisioning: this.provisioning,
        injectsSecrets: this.injectsSecrets,
      },
      now,
      withEgress,
    );
  }

  reservedFor(
    runner: RunnerId,
    pool: PoolId,
    now: Date,
    withEgress = false,
  ): Run {
    const { stage } = this;

    if (this.injectsSecrets && !withEgress) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} carries secrets or a Spotlight token. Only a sandbox with egress can run it: a host, or a push pool that names an egress.`,
      );
    }

    if (stage.kind !== 'queued' || !this.provisionableAt(now, withEgress)) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is ${this.state}${this.reservation ? ' and reserved' : ''}. It cannot be reserved for a new runner.`,
      );
    }

    const reserved = this.with({
      stage: {
        ...stage,
        reservation: RunnerReservation.from(runner, pool, now),
      },
    });

    reserved.record(new RunReserved(this.id, this.workspaceId, runner, pool));

    return reserved;
  }

  unreservedFor(runner: RunnerId): Run {
    const { stage } = this;

    if (stage.kind !== 'queued' || !stage.reservation?.isFor(runner)) {
      return this;
    }

    const unreserved = this.with({ stage: { ...stage, reservation: null } });
    unreserved.recordReservationDropped(runner);

    return unreserved;
  }

  provisionFailed(runner: RunnerId, failure: ProvisionFailure, now: Date): Run {
    const { stage } = this;

    if (stage.kind !== 'queued' || !stage.reservation?.isFor(runner)) {
      return this;
    }

    const provisioning = this.provisioning.recordFailure(failure, now);
    const failed = new RunProvisionFailed(
      this.id,
      this.workspaceId,
      this.attempt,
      failure.kind,
      failure.detail,
      now,
    );

    if (!provisioning.exhausted) {
      const retried = this.with({
        stage: { ...stage, reservation: null },
        provisioning,
      });
      retried.record(failed);
      retried.recordReservationDropped(runner);

      return retried;
    }

    const outcome = RunOutcome.unprovisioned(failure, provisioning.attempts);
    const ended = this.with({
      stage: this.endedWith(outcome, now, null),
      provisioning,
      spent: this.spentUntil(now),
    });

    ended.record(failed);
    ended.recordReservationDropped(runner);

    ended.record(
      new RunEnded(
        this.id,
        this.workspaceId,
        this.requester,
        outcome,
        null,
        null,
        null,
        this.attempt,
        ended.askedAPerson,
        this.hasStarted,
        false,
        now,
        'provision-failure',
      ),
    );

    return ended;
  }

  expireLease(now: Date): Run {
    if (!this.leaseExpired(now)) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is ${this.state} and its lease is still valid. Its lease cannot expire yet.`,
      );
    }

    return this.lostTo(now, RunOutcome.lost);
  }

  timedOut(by: RunnerId, now: Date): Run {
    this.leasedTo(by, 'time out');

    return this.lostTo(now, RunOutcome.timedOut, [
      ...this.timedOutAttempts,
      this.attempt,
    ]);
  }

  private lostTo(
    now: Date,
    outcome: (attempts: number) => RunOutcome,
    timedOutAttempts: readonly RunAttempt[] = this.timedOutAttempts,
  ): Run {
    const next = this.stopRequested
      ? this.endedAsStopped(null, now)
      : LOST.exhaustedAfter(this.expiredLeases) || this.askedAPerson
        ? this.exhaust(outcome(this.expiredLeases), now)
        : this.backOnTheQueue('requeue', now).with({ timedOutAttempts });

    if (this.claimedBy) {
      next.record(
        new RunLeaseExpired(
          this.id,
          this.workspaceId,
          this.claimedBy,
          now,
          this.attempt,
        ),
      );
    }

    return next;
  }

  private get expiredLeases(): number {
    return (
      this.attempt.number -
      this.suspendedAttempts.length -
      this.unfetchedAttempts.length -
      this.heldAttempts.length -
      this.retryProbeAttempts.length
    );
  }

  private exhaust(outcome: RunOutcome, now: Date): Run {
    const exhausted = this.with({
      stage: this.endedWith(outcome, now, null),
      spent: this.spentUntil(now),
    });

    exhausted.record(
      new RunExhausted(
        this.id,
        this.workspaceId,
        this.requester,
        this.attempt,
        this.expiredLeases,
        this.askedAPerson,
        outcome.failure?.code ?? null,
        this.hasStarted,
        now,
      ),
    );

    return exhausted;
  }

  private backOnTheQueue(event: 'requeue' | 'resume', now: Date): Run {
    return this.with({
      spent: this.spentUntil(now),
      stage: { kind: RUN_LIFECYCLE.next(event, this.state), reservation: null },
      queuedAt: now,
      attempt: this.attempt.next(),
      provisioning: Provisioning.none(),
      requeueCount: RequeueCount.none(),
    });
  }

  unclaimedBy(by: RunnerId, now: Date): Run {
    const stage = this.leasedTo(by, 'unclaim');

    if (stage.started) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} has started. It cannot be unclaimed.`,
      );
    }

    if (this.stopRequested) {
      return this.endedAsStopped(by, now);
    }

    const unclaimed = this.with({
      spent: this.spentUntil(now),
      stage: {
        kind: RUN_LIFECYCLE.next('requeue', stage.kind),
        reservation: null,
      },
      queuedAt: now,
    });

    unclaimed.record(new RunUnclaimed(this.id, this.workspaceId, by));

    return unclaimed;
  }

  startedIn(by: RunnerId, image: RunnerImage, now: Date): Run {
    const stage = this.leasedTo(by, 'start');

    if (!image.isPinned) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} must record its image by digest, not ${image.value}.`,
      );
    }

    const wanted = this.placement.image;

    if (wanted && wanted.repository !== image.repository) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} runs in ${wanted.value}, not ${image.value}.`,
      );
    }

    if (stage.started?.ranIn.equals(image)) {
      return this;
    }

    const started = this.with({
      stage: {
        ...stage,
        started: { ranIn: image, at: stage.started?.at ?? now },
      },
      spent: stage.started
        ? this.spent
        : this.spent.startedAfter(this.queuedAt, now),
    });

    started.record(new RunStarted(this.id, this.workspaceId, by));

    return started;
  }

  startsFrom(
    attempt: RunAttempt,
    by: RunnerId,
    started: RunStart,
    now: Date,
  ): Run {
    this.assertStillOn(attempt, by);
    this.leasedTo(by, 'record the start of');

    if (!this.spec.reportsStartingPoint) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} reports no starting point.`,
      );
    }

    const { restored } = started;

    if (restored && !this.restored(restored)) {
      throw new InvalidStartingPointError(
        `names archive ${restored.id.value}, which run ${this.id.value} did not restore`,
      );
    }

    const reported: ReportedStart = {
      archive: restored?.id ?? null,
      checkouts: started.checkouts,
    };

    if (this.startedFrom) {
      if (this.startedFrom.attempt < this.attempt.number) {
        return this;
      }

      if (this.startedFrom.sameAs(reported)) {
        return this;
      }

      throw new InvalidRunTransitionError(
        `Run ${this.id.value} already recorded a different starting point.`,
      );
    }

    const point = StartingPoint.of({
      ...reported,
      attempt: this.attempt.number,
      at: now,
    });
    const wanted = [...this.spec.checkoutFolders].sort();
    const named = point.paths;

    if (
      wanted.length !== named.length ||
      wanted.some((each, at) => each !== named[at])
    ) {
      throw new InvalidStartingPointError(
        `names the checkouts of the run (${wanted.join(', ') || 'none'}), not ${named.join(', ') || 'none'}`,
      );
    }

    const recorded = this.with({ startedFrom: point });

    recorded.record(
      new RunStartingPointRecorded(this.id, this.workspaceId, by),
    );

    return recorded;
  }

  renewLease(by: RunnerId, now: Date): Run {
    const stage = this.leasedTo(by, 'renew the lease on');

    return this.with({
      stage: { ...stage, leaseExpiresAt: this.leaseFrom(now) },
    });
  }

  complete(
    by: RunnerId,
    outcome: RunOutcome,
    report: HandoverReport,
    now: Date,
    retryProbe = false,
    workspaceHoldsKey = false,
  ): Run {
    this.leasedTo(by, 'complete');

    if (this.stopRequested) {
      return this.endedTurn(by, outcome, report, now);
    }

    const code = outcome.failure?.code;

    if (
      code === 'usage-limited' ||
      code === 'secrets-not-allowed' ||
      (code === 'credential-rejected' && !this.usedItsOwnKey(workspaceHoldsKey))
    ) {
      return this.afterTheHold(code, by, outcome, report, now, retryProbe);
    }

    if (outcome.failure?.code !== 'unfetched') {
      return this.endedTurn(by, outcome, report, now);
    }

    const tries = this.unfetchedAttempts.length + 1;
    const at = outcome.failure.retry.nextAttemptAt(tries, now);

    return at === null
      ? this.endedTurn(by, outcome.after(tries), report, now)
      : this.fetchedAgainAt(at, by, now);
  }

  // A run that waits out holds goes back on the queue, where its harness's hold keeps it until the limit resets or the credential works again, a few times at most. One whose operator took away the permission to use secrets, or the platform provisioner, waits there for a runner that may use them, with no hold. The run a person's retry let through goes back at no cost, as it never chose to start then (R11-P3-91).
  private afterTheHold(
    code: keyof typeof LEFT_TO_WAIT,
    by: RunnerId,
    outcome: RunOutcome,
    report: HandoverReport,
    now: Date,
    retryProbe: boolean,
  ): Run {
    if (!this.policy.waitsOutHolds || !outcome.failure) {
      return this.endedTurn(by, outcome, report, now);
    }

    const tries = this.heldAttempts.length + 1;

    if (!retryProbe && outcome.failure.retry.exhaustedAfter(tries)) {
      return this.endedTurn(by, outcome.after(tries), report, now);
    }

    const again = this.backOnTheQueue('requeue', now).with(
      retryProbe
        ? { retryProbeAttempts: [...this.retryProbeAttempts, this.attempt] }
        : { heldAttempts: [...this.heldAttempts, this.attempt] },
    );

    const Left = LEFT_TO_WAIT[code];

    again.record(new Left(this.id, this.workspaceId, by, now, this.attempt));

    return again;
  }

  private endedTurn(
    by: RunnerId,
    outcome: RunOutcome,
    report: HandoverReport,
    now: Date,
  ): Run {
    const stage = this.leasedTo(by, 'complete');

    const ended = this.with({
      stage: this.endedWith(outcome, now, stage.by),
      spent: this.spentUntil(now),
      ...this.headsIn(report),
    });

    ended.record(
      new RunEnded(
        this.id,
        this.workspaceId,
        this.requester,
        outcome,
        by,
        report.handover ?? null,
        report.session ?? null,
        this.attempt,
        ended.askedAPerson,
        this.hasStarted,
        true,
        now,
        'turn',
      ),
    );

    return ended;
  }

  private fetchedAgainAt(at: Date, by: RunnerId, now: Date): Run {
    const again = this.backOnTheQueue('requeue', now).with({
      unfetchedAttempts: [...this.unfetchedAttempts, this.attempt],
      requeueCount: RequeueCount.heldUntil(at),
    });

    again.record(
      new RunUnfetched(this.id, this.workspaceId, by, now, this.attempt, at),
    );

    return again;
  }

  mayActBeyondItself(what: string): void {
    if (!this.policy.actsBeyondItself) {
      throw new RunActsOnlyOnItselfError(what);
    }
  }

  askedAPersonBy(by: RunnerId): Run {
    this.leasedTo(by, 'ask a person on');

    if (this.policy.asks !== 'recorded') {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} must ask a person through its requester.`,
      );
    }

    if (this.askedAPerson) {
      return this;
    }

    const asked = this.with({ askedAPerson: true });

    asked.record(new RunAskedAPerson(this.id, this.workspaceId, by));

    return asked;
  }

  reportTurn(
    by: RunnerId,
    outcome: RunOutcome,
    report: HandoverReport,
    now: Date,
    retryProbe = false,
    workspaceHoldsKey = false,
  ): Run {
    if (!this.policy.holdsTurn || !outcome.handsOver) {
      return this.complete(
        by,
        outcome,
        report,
        now,
        retryProbe,
        workspaceHoldsKey,
      );
    }

    const stage = this.leasedTo(by, 'hand over');

    const suspended = this.with({
      stage: {
        kind: RUN_LIFECYCLE.next('suspend', stage.kind),
        outcome,
        turn: RunTurn.pending(report, by, now),
        started: stage.started,
        stopRequestedAt: stage.stopRequestedAt,
      },
      spec: this.spec.resumingIn(report.session, report.handover),
      suspendedAttempts: [...this.suspendedAttempts, this.attempt],
      spent: this.spentUntil(now),
      ...this.headsIn(report),
    });

    suspended.record(
      new RunSuspended(
        this.id,
        this.workspaceId,
        this.requester,
        by,
        now,
        this.attempt,
      ),
    );

    return suspended;
  }

  private headsIn(report: HandoverReport): {
    endHeads?: readonly CheckoutHead[];
    endHeadsAttempt?: number;
  } {
    return report.heads.length > 0
      ? { endHeads: report.heads, endHeadsAttempt: this.attempt.number }
      : {};
  }

  turnAt(attempt: RunAttempt): RunTurn | null {
    return this.suspendedOn(attempt)?.turn ?? null;
  }

  private suspendedOn(attempt: RunAttempt): SuspendedStage | null {
    const { stage } = this;

    return stage.kind === 'suspended' && this.attempt.equals(attempt)
      ? stage
      : null;
  }

  keep(attempt: RunAttempt, now: Date): Run {
    const stage = this.suspendedOn(attempt);

    if (!stage?.turn.pending) {
      return this;
    }

    if (stage.stopRequestedAt) {
      return this.endedUnstarted(
        RunOutcome.stopped(ExitCode.notRun()),
        now,
        'stop',
      );
    }

    const kept = this.with({
      stage: {
        kind: stage.kind,
        outcome: stage.outcome,
        started: stage.started,
        turn: stage.turn.kept(),
        stopRequestedAt: null,
      },
    });

    kept.record(this.paused(stage.turn.suspendedAt, false));

    return kept;
  }

  resumed(
    attempt: RunAttempt | null,
    because: 'messages' | 'answered',
    joining: readonly RunCheckout[],
    now: Date,
    tools: RunToolChange = NO_TOOL_CHANGE,
    pullRequestOpened = false,
    harnessKeys: readonly SecretName[] | null = null,
  ): Run {
    const turn = attempt === null ? this.turn : this.turnAt(attempt);

    if (this.state !== 'suspended' || !turn) {
      return this;
    }

    if (attempt === null && turn.pending) {
      return this;
    }

    if (this.stopRequested) {
      return this.endedUnstarted(
        RunOutcome.stopped(ExitCode.notRun()),
        now,
        'stop',
      );
    }

    const joined = this.spec
      .join(joining)
      .withToolChange(
        this.ordered.policy.actsBeyondItself ? tools : NO_TOOL_CHANGE,
      );
    const opened = pullRequestOpened ? joined.withPullRequestOpened() : joined;
    const spec = harnessKeys === null ? opened : Run.keyed(opened, harnessKeys);
    const resumed = this.with({ spec }).backOnTheQueue('resume', now);

    resumed.record(new RunResumed(this.id, this.workspaceId));

    // A turn its requester kept has its pause already.
    if (turn.pending) {
      resumed.record(
        because === 'messages'
          ? this.paused(now, true)
          : this.paused(turn.suspendedAt, false),
      );
    }

    return resumed;
  }

  /** Whether a rejected credential was the runner's own and not one every run of the harness shares: the workspace holds a harness key that this run did not wear, so its runner signed in with a key of its own or none. Such a rejection fails the run alone and holds no harness (R11-P2-129). */
  usedItsOwnKey(workspaceHoldsKey: boolean): boolean {
    return workspaceHoldsKey && this.spec.harnessKeys.length === 0;
  }

  // A resumed run wears the harness keys its workspace holds now, as a new run would, so it is placed and keyed for them (R11-P2-129). Keys its own sandbox variables already name leave it with the keys it wore.
  private static keyed(spec: RunSpec, keys: readonly SecretName[]): RunSpec {
    try {
      return spec.wearingHarnessKeys(keys);
    } catch (error) {
      if (error instanceof InvalidRunSpecError) {
        return spec;
      }
      throw error;
    }
  }

  finished(attempt: RunAttempt): Run {
    const stage = this.suspendedOn(attempt);

    if (!stage) {
      return this;
    }

    const { outcome, turn } = stage;
    const ended = this.with({
      stage: this.endedWith(outcome, turn.suspendedAt, null),
    });

    ended.record(
      new RunEnded(
        this.id,
        this.workspaceId,
        this.requester,
        outcome,
        turn.reportedBy,
        null,
        null,
        this.attempt,
        ended.askedAPerson,
        this.hasStarted,
        false,
        turn.suspendedAt,
        'turn',
      ),
    );

    return ended;
  }

  private paused(at: Date, resumesAtOnce: boolean): RunPaused {
    return new RunPaused(
      this.id,
      this.workspaceId,
      this.attempt,
      at,
      resumesAtOnce,
    );
  }

  get takesFilesAtCompletion(): boolean {
    return !this.policy.holdsTurn;
  }

  get handsOverFiles(): boolean {
    return this.policy.actsBeyondItself;
  }

  get hasStarted(): boolean {
    return this.startedAt !== null || this.attempt.number > 1;
  }

  private endedAsStopped(by: RunnerId | null, now: Date): Run {
    const outcome = RunOutcome.stopped(
      by ? ExitCode.clean() : ExitCode.notRun(),
    );
    const ended = this.with({
      stage: this.endedWith(outcome, now, this.claimedBy),
      spent: this.spentUntil(now),
    });

    ended.record(
      new RunEnded(
        this.id,
        this.workspaceId,
        this.requester,
        outcome,
        by,
        null,
        null,
        this.attempt,
        ended.askedAPerson,
        this.hasStarted,
        false,
        now,
        'stop',
      ),
    );

    return ended;
  }

  private refused(outcome: RunOutcome, now: Date): Run {
    const ended = this.endedQueued(outcome, now);

    ended.record(
      new RunEnded(
        this.id,
        this.workspaceId,
        this.requester,
        outcome,
        null,
        null,
        null,
        this.attempt,
        ended.askedAPerson,
        this.hasStarted,
        false,
        now,
        'refusal',
      ),
    );

    return ended;
  }

  claimableAt(now: Date): boolean {
    return this.requeueCount.claimableAt(now);
  }

  requeue(by: RunnerId, now: Date, because: string): Run {
    const stage = this.leasedTo(by, 'requeue');

    if (this.stopRequested) {
      return this.endedUnstarted(
        RunOutcome.stopped(ExitCode.notRun()),
        now,
        'stop',
      );
    }

    const requeueCount = this.requeueCount.requeuedAt(now);

    if (requeueCount.exhausted) {
      return this.endedUnstarted(
        RunOutcome.unanswered(because, requeueCount.count),
        now,
        'requeue-limit',
      );
    }

    const requeued = this.with({
      spent: this.spentUntil(now),
      stage: {
        kind: RUN_LIFECYCLE.next('requeue', stage.kind),
        reservation: null,
      },
      queuedAt: now,
      requeueCount,
    });

    requeued.record(new RunRequeued(this.id, this.workspaceId, by));

    return requeued;
  }

  private endedUnstarted(
    outcome: RunOutcome,
    now: Date,
    endedBy: RunEnding,
  ): Run {
    const ended = this.with({
      stage: this.endedWith(outcome, now, null),
      spent: this.spentUntil(now),
    });

    ended.record(
      new RunEnded(
        this.id,
        this.workspaceId,
        this.requester,
        outcome,
        null,
        null,
        null,
        this.attempt,
        ended.askedAPerson,
        this.hasStarted,
        false,
        now,
        endedBy,
      ),
    );

    return ended;
  }

  briefedBy(
    by: RunnerId,
    briefing: {
      readonly sections: readonly BriefingSection[];
      readonly skipped: readonly SkippedHook[] | null;
    },
    now: Date,
  ): Run {
    this.leasedTo(by, 'brief');

    const spec = this.spec.withHookBriefing(
      this.attempt.number,
      briefing.sections,
      briefing.skipped,
    );

    if (spec === this.spec) {
      return this;
    }

    const briefed = this.with({ spec });
    const earlier = this.spec.hookBriefing;
    const later = spec.hookBriefing;
    const { added, removed } = later
      ? later.changeFrom(earlier)
      : {
          added: [],
          removed:
            earlier?.attempt === this.attempt.number
              ? earlier.hooksOutOf(null)
              : [],
        };

    if (added.length > 0 || removed.length > 0) {
      briefed.record(
        new RunBriefed(
          this.id,
          this.workspaceId,
          this.requester,
          this.attempt,
          now,
          added,
          removed,
        ),
      );
    }

    if (later?.skipped && later.skippedOtherwiseThan(earlier)) {
      briefed.record(
        new RunStartHooksSkipped(
          this.id,
          this.workspaceId,
          this.requester,
          this.attempt,
          now,
          later.skipped,
        ),
      );
    }

    return briefed;
  }

  deniedStart(by: RunnerId, reason: string, now: Date): Run {
    this.leasedTo(by, 'deny the start of');

    return this.endedUnstarted(
      RunOutcome.refused([{ description: reason }]),
      now,
      'refusal',
    );
  }

  cancel(reason: string, now: Date): CancelledRun {
    const started = this.hasStarted;
    const { stage } = this;

    switch (stage.kind) {
      case 'queued':
        return { run: this.cancelQueued(reason, now), was: 'queued', started };
      case 'claimed':
        return { run: this.requestStop(now), was: 'claimed', started };
      case 'suspended':
        return { run: this.endedAsItPaused(stage), was: 'suspended', started };
      case 'cancelled':
      case 'completed':
      case 'failed':
        return { run: this, was: 'ended', started };
    }
  }

  cancelledIfQueued(reason: string, now: Date): QueuedCancellation {
    if (this.hasEnded) {
      return { run: this, outcome: 'ended' };
    }

    if (this.state !== 'queued') {
      return { run: this, outcome: 'claimed' };
    }

    return {
      run: this.cancelQueued(reason, now),
      outcome: 'cancelled',
      started: this.hasStarted,
    };
  }

  private endedAsItPaused(stage: SuspendedStage): Run {
    const { outcome, turn } = stage;
    const endedAt = turn.suspendedAt;
    const ended = this.with({
      stage: this.endedWith(outcome, endedAt, null),
      spent: this.spentUntil(endedAt),
    });

    ended.record(
      new RunEnded(
        this.id,
        this.workspaceId,
        this.requester,
        outcome,
        turn.reportedBy,
        null,
        null,
        this.attempt,
        ended.askedAPerson,
        this.hasStarted,
        false,
        endedAt,
        'cancellation',
      ),
    );

    return ended;
  }

  // How its last attempt ended in the agent's own work, for a run that waits on the queue to try again: it timed out. A cancellation then hides no stop of its own.
  get endedInItsWork(): 'timed-out' | null {
    const last = this.attempt.number - 1;

    return this.timedOutAttempts.some((each) => each.number === last)
      ? 'timed-out'
      : null;
  }

  // The failure its end names, as its events say it. A run is cancelled only on the queue, where the failure is of the attempt it waited to retry.
  get endFailure(): RunFailureCode | null {
    return this.state === 'cancelled'
      ? this.endedInItsWork
      : (this.outcome?.failure?.code ?? null);
  }

  private cancelQueued(reason: string, now: Date): Run {
    const outcome = RunOutcome.cancelled(reason);
    const cancelled = this.endedQueued(outcome, now);

    cancelled.record(
      new RunCancelled(
        this.id,
        this.workspaceId,
        this.requester,
        this.attempt,
        this.askedAPerson,
        this.hasStarted,
        now,
        this.endedInItsWork,
      ),
    );

    return cancelled;
  }

  private endedQueued(outcome: RunOutcome, now: Date): Run {
    const ended = this.with({
      stage: this.endedWith(outcome, now, null),
      spent: this.spentUntil(now),
    });

    if (this.reservation) {
      ended.recordReservationDropped(this.reservation.runner);
    }

    return ended;
  }

  requestStop(now: Date): Run {
    const { stage } = this;

    if (stage.kind === 'suspended') {
      const { turn } = stage;

      if (turn.state === 'kept') {
        return this.endedUnstarted(
          RunOutcome.stopped(ExitCode.notRun()),
          now,
          'stop',
        );
      }

      return stage.stopRequestedAt
        ? this
        : this.stoppingAt({
            kind: stage.kind,
            outcome: stage.outcome,
            started: stage.started,
            turn,
            stopRequestedAt: now,
          });
    }

    if (stage.kind !== 'claimed') {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is ${this.state}. It cannot be stopped.`,
      );
    }

    return stage.stopRequestedAt
      ? this
      : this.stoppingAt({ ...stage, stopRequestedAt: now });
  }

  private stoppingAt(stage: ClaimedStage | SuspendedStage): Run {
    const stopping = this.with({ stage });

    stopping.record(new RunStopRequested(this.id, this.workspaceId));

    return stopping;
  }

  get hasCompleted(): boolean {
    return this.state === 'completed';
  }

  get hasEnded(): boolean {
    return (TERMINAL_RUN_STATES as readonly RunState[]).includes(this.state);
  }

  get stopRequested(): boolean {
    return this.stopRequestedAt !== null;
  }

  wasClaimedBy(runner: RunnerId): boolean {
    return this.claimedBy?.equals(runner) ?? false;
  }

  assertLeasedBy(by: RunnerId): void {
    this.leasedTo(by, 'act on');
  }

  journalFor(by: RunnerId): RunAttempt {
    this.leasedTo(by, 'journal');

    return this.attempt;
  }

  attemptInTurn(attempt: number): RunAttempt | null {
    return this.isLeased && this.attempt.number === attempt
      ? this.attempt
      : null;
  }

  journalAfterTurnOf(attempt: number): RunAttempt | null {
    const reported = this.attemptNumbered(attempt);

    if (
      reported?.equals(this.attempt) &&
      (this.isLeased || this.state === 'queued')
    ) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is ${this.state}. Attempt ${attempt} has not reported its turn.`,
      );
    }

    return reported;
  }

  attemptNumbered(attempt: number): RunAttempt | null {
    return Number.isInteger(attempt) &&
      attempt >= 1 &&
      attempt <= this.attempt.number
      ? RunAttempt.of(this.id, attempt)
      : null;
  }

  assertStillOn(attempt: RunAttempt, by: RunnerId): void {
    if (!this.isStillOn(attempt, by)) {
      throw new RunAttemptOverError(this.id.value, attempt.number);
    }
  }

  isStillOn(attempt: RunAttempt, by: RunnerId): boolean {
    return this.isLeasedBy(by) && attempt.equals(this.attempt);
  }

  // A runner holds this attempt or can still claim it, also after another one gave it back.
  isOpenOn(attempt: RunAttempt): boolean {
    return (
      (this.isLeased || this.state === 'queued') && attempt.equals(this.attempt)
    );
  }

  // The platform pool takes it only with the permission of the operator.
  get usesSecrets(): boolean {
    return this.spec.usesSecrets;
  }

  // It needs a sandbox with egress. A real value in its sandbox needs none.
  get injectsSecrets(): boolean {
    return this.spec.injectedSecrets.length > 0;
  }

  isLeasedBy(runner: RunnerId): boolean {
    return this.isLeased && this.wasClaimedBy(runner);
  }

  private get isLeased(): boolean {
    return this.stage.kind === 'claimed';
  }

  attemptClaimedBy(runner: RunnerId): RunAttempt | null {
    return this.wasClaimedBy(runner) ? this.attempt : null;
  }

  sandboxEnv(
    attempt: RunAttempt,
    runner: RunnerId,
  ): readonly RunSandboxVariable[] {
    this.assertStillOn(attempt, runner);

    return this.spec.sandboxEnv;
  }

  injectedSecretsFor(runner: RunnerId): readonly SecretName[] {
    return this.isLeasedBy(runner) ? this.spec.injectedSecrets : [];
  }

  isEnabled(tool: Tool): boolean {
    return this.spec.enables(tool);
  }

  pinnedFor(tool: Tool): Tool | null {
    return this.spec.pinned(tool);
  }

  leaseExpired(now: Date): boolean {
    const { stage } = this;

    return (
      stage.kind === 'claimed' &&
      stage.leaseExpiresAt.getTime() <= now.getTime()
    );
  }

  private with(part: {
    ordered?: RunOrdered;
    placement?: RunnerPlacement;
    stage?: RunStage;
    attempt?: RunAttempt;
    provisioning?: Provisioning;
    requeueCount?: RequeueCount;
    spec?: RunSpec;
    suspendedAttempts?: readonly RunAttempt[];
    unfetchedAttempts?: readonly RunAttempt[];
    heldAttempts?: readonly RunAttempt[];
    timedOutAttempts?: readonly RunAttempt[];
    retryProbeAttempts?: readonly RunAttempt[];
    startedFrom?: StartingPoint | null;
    askedAPerson?: boolean;
    queuedAt?: Date;
    endHeads?: readonly CheckoutHead[];
    endHeadsAttempt?: number;
    spent?: TimeSpent;
    ranOn?: RunnerSource | null;
  }): Run {
    const next = new Run(
      this.id,
      this.workspaceId,
      this.harness,
      this.priority,
      part.ordered ?? this.ordered,
      part.spec ?? this.spec,
      part.placement ?? this.placement,
      part.stage ?? this.stage,
      part.attempt ?? this.attempt,
      part.provisioning ?? this.provisioning,
      part.requeueCount ?? this.requeueCount,
      part.suspendedAttempts ?? this.suspendedAttempts,
      part.unfetchedAttempts ?? this.unfetchedAttempts,
      part.heldAttempts ?? this.heldAttempts,
      part.timedOutAttempts ?? this.timedOutAttempts,
      part.retryProbeAttempts ?? this.retryProbeAttempts,
      part.startedFrom !== undefined ? part.startedFrom : this.startedFrom,
      part.askedAPerson ?? this.askedAPerson,
      this.version,
      this.orderFingerprint,
      part.queuedAt ?? this.queuedAt,
      this.createdAt,
      part.endHeads ?? this.endHeads,
      part.endHeadsAttempt ?? this.endHeadsAttempt,
      part.spent ?? this.spent,
      part.ranOn !== undefined ? part.ranOn : this.ranOn,
    );

    next.inheritEvents(this);

    return next;
  }

  private spentUntil(now: Date): TimeSpent {
    if (!isActive(this.state)) {
      return this.spent;
    }

    return this.startedAt
      ? this.spent.ranBetween(this.startedAt, now)
      : this.spent.queuedBetween(this.queuedAt, now);
  }

  private recordReservationDropped(runner: RunnerId): void {
    this.record(new RunReservationDropped(this.id, this.workspaceId, runner));
  }

  private leaseFrom(now: Date): Date {
    return new Date(now.getTime() + LEASE_DURATION_MS);
  }

  private endedWith(
    outcome: RunOutcome,
    endedAt: Date,
    by: RunnerId | null,
  ): RunStage {
    return {
      kind: RUN_LIFECYCLE.next(endEventOf(outcome), this.state),
      outcome,
      endedAt,
      by,
      ...soFarIn(this.stage),
    };
  }

  private leasedTo(by: RunnerId, action: string): ClaimedStage {
    const { stage } = this;

    if (stage.kind !== 'claimed') {
      throw new InvalidRunTransitionError(
        `Cannot ${action} run ${this.id.value} while it is ${this.state}.`,
      );
    }
    if (!stage.by.equals(by)) {
      throw new InvalidRunTransitionError(
        `Run ${this.id.value} is claimed by runner ${stage.by.value}.`,
      );
    }

    return stage;
  }
}
