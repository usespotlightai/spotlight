import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import { ReplayCheckStopRequested } from '@replays/domain/events/replay-check-stop-requested.event';
import { InvalidReplayCheckError } from '@replays/domain/exceptions/invalid-replay-check.error';
import { ReplayCheckUnstoppableError } from '@replays/domain/exceptions/replay-check-unstoppable.error';
import { baselineFor } from '@replays/domain/services/baseline';
import {
  SCORING_FIELDS,
  type ScoringField,
} from '@replays/domain/services/live-scoring';
import type {
  CheckResult,
  UndecidedBecause,
} from '@replays/domain/services/replay-check-result';
import type { BaselineStatus } from '@replays/domain/value-objects/baseline-status';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import type { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import {
  baselineRepeatsFor,
  isValidRepeatCount,
  MAX_REPEATS,
} from '@replays/domain/value-objects/replay-repeats';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import type { SetEntriesDigest } from '@replays/domain/value-objects/set-entries-digest.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface State {
  readonly id: ReplayCheckId;
  readonly station: ReplayedStation;
  readonly stationKey: string;
  readonly setId: ReplaySetId;
  readonly setEntries: SetEntriesDigest;
  readonly attempt: number;
  readonly candidateId: CandidateId;
  readonly replayId: ReplayId | null;
  readonly reused: ReusedReplays | null;
  readonly ref: PlannedRef;
  readonly liveFingerprint: StationFingerprint;
  readonly candidateFingerprint: StationFingerprint;
  readonly liveHashes: StationHashes;
  readonly candidateHashes: StationHashes;
  readonly threshold: ReplayThreshold;
  readonly repeats: number;
  readonly scoringPinnedToLive: readonly ScoringField[];
  readonly baseline: BaselineStatus;
  // The pattern the checked pull request fixes: the check replays the pattern's tasks, among the others, and compares its per-run signal.
  readonly aim: PatternAim | null;
  // When a person stopped it: it then ends undecided, whatever its replays or a baseline it shares do next.
  readonly stoppedAt: Date | null;
  // When a later check of its pull request replaced it with no replay of its own to stop: before that existed, and it then never starts, or after it ended with no baseline yet, and that then never starts.
  readonly supersededAt: Date | null;
  readonly createdAt: Date;
  readonly version: number;
}

export interface CheckStopping {
  readonly result: CheckResult;
  readonly replay: Replay | null;
  readonly baseline: Replay | null;
  readonly baselineMeasuredByOthers: boolean;
}

// What a check has come to, as it was last evaluated.
export type CheckStanding = Pick<
  CheckStopping,
  'result' | 'replay' | 'baseline'
>;

export interface ReplacedCheck {
  readonly check: ReplayCheck;
  // Its own replay, still to be stopped.
  readonly replay: Replay | null;
}

type MeasuredBaseline = Pick<Replay, 'id' | 'startedAt' | 'current'>;

type OwnReplay = Pick<Replay, 'startedAt' | 'endedAt' | 'pairwiseReferenceId'>;

export interface StoppedCheck {
  readonly check: ReplayCheck;
  readonly replays: readonly Replay[];
  // Its baseline runs on, because another running check measures against it.
  readonly keptBaseline: boolean;
}

const REUSABLE: readonly CheckResult[] = ['running', 'passed', 'failed'];

export interface ReusedEvidence {
  readonly seed: boolean;
  readonly reused: boolean;
  readonly own: boolean;
}

const inScoringOrder = (fields: readonly ScoringField[]): ScoringField[] =>
  SCORING_FIELDS.filter((field) => fields.includes(field));

export class ReplayCheck extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static start(
    input: Omit<
      State,
      'replayId' | 'baseline' | 'version' | 'aim' | 'stoppedAt' | 'supersededAt'
    > & {
      setRuns: readonly RunId[];
      replayId: ReplayId;
      by: ChangeActor;
      aim?: PatternAim | null;
    },
  ): ReplayCheck {
    const { by, setRuns, replayId, aim, ...rest } = input;
    const state: State = {
      ...rest,
      aim: aim ?? null,
      stoppedAt: null,
      supersededAt: null,
      replayId: rest.reused?.coversAll(setRuns) ? null : replayId,
      baseline: 'awaiting',
      version: 0,
    };

    if (state.candidateHashes.runsAs(state.liveHashes)) {
      throw new InvalidReplayCheckError(
        'must check a planned change, not the live config',
      );
    }
    if (!Number.isInteger(state.attempt) || state.attempt < 1) {
      throw new InvalidReplayCheckError('attempts must count from 1');
    }
    if (state.reused && !state.reused.within(setRuns)) {
      throw new InvalidReplayCheckError(
        'must reuse replays only of runs in its set',
      );
    }
    if (!isValidRepeatCount(state.repeats)) {
      throw new InvalidReplayCheckError(
        `repeats must be from 1 to ${MAX_REPEATS}`,
      );
    }

    const started = new ReplayCheck(ReplayCheck.ordered(state));

    started.record(
      new ReplayCheckStarted(
        started.id,
        started.teamId,
        ConfigurationChange.created(
          {
            resource: 'replay-check',
            id: started.id.value,
            key: started.ref.label ?? started.id.value,
          },
          by,
        ),
      ),
    );

    return started;
  }

  static nextAttemptAfter(
    earlier: readonly ReplayCheck[],
    change: CheckedChange,
  ): number {
    return (
      Math.max(
        0,
        ...earlier
          .filter((each) => each.change.equals(change))
          .map((each) => each.attempt),
      ) + 1
    );
  }

  // Checks of a pull request replace one another in the order they start in, so each starts after those before it, also when the clocks of two servers differ.
  static startsAfter(ofPullRequest: readonly ReplayCheck[], now: Date): Date {
    return new Date(
      Math.max(
        now.getTime(),
        ...ofPullRequest.map((each) => each.createdAt.getTime() + 1),
      ),
    );
  }

  static rehydrate(state: State): ReplayCheck {
    return new ReplayCheck(ReplayCheck.ordered(state));
  }

  // A check runs under a number: the line's, or what the station's A/A noise allows, set before it starts.
  private static limitOf(threshold: ReplayThreshold): number {
    if (threshold.maxRegressions === null) {
      throw new InvalidReplayCheckError(
        'must run under a regression limit set before it starts',
      );
    }

    return threshold.maxRegressions;
  }

  private static ordered(state: State): State {
    ReplayCheck.limitOf(state.threshold);

    return {
      ...state,
      scoringPinnedToLive: inScoringOrder(state.scoringPinnedToLive),
    };
  }

  get id(): ReplayCheckId {
    return this.state.id;
  }

  get station(): ReplayedStation {
    return this.state.station;
  }

  get workspaceId(): WorkspaceId {
    return this.state.station.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.station.teamId;
  }

  get stationKey(): string {
    return this.state.stationKey;
  }

  get setId(): ReplaySetId {
    return this.state.setId;
  }

  get setEntries(): SetEntriesDigest {
    return this.state.setEntries;
  }

  get attempt(): number {
    return this.state.attempt;
  }

  get candidateId(): CandidateId {
    return this.state.candidateId;
  }

  get replayId(): ReplayId | null {
    return this.state.replayId;
  }

  get reused(): ReusedReplays | null {
    return this.state.reused;
  }

  get ref(): PlannedRef {
    return this.state.ref;
  }

  get liveFingerprint(): StationFingerprint {
    return this.state.liveFingerprint;
  }

  get candidateFingerprint(): StationFingerprint {
    return this.state.candidateFingerprint;
  }

  get change(): CheckedChange {
    return CheckedChange.of(this.state.candidateHashes, this.state.liveHashes);
  }

  get liveHashes(): StationHashes {
    return this.state.liveHashes;
  }

  get candidateHashes(): StationHashes {
    return this.state.candidateHashes;
  }

  get threshold(): ReplayThreshold {
    return this.state.threshold;
  }

  get maxRegressions(): number {
    return ReplayCheck.limitOf(this.state.threshold);
  }

  get repeats(): number {
    return this.state.repeats;
  }

  get aim(): PatternAim | null {
    return this.state.aim;
  }

  get baselineRepeats(): number {
    return baselineRepeatsFor(this.state.repeats);
  }

  // The line's ceiling is what the check spends in all: with a baseline of its own, the change and the baseline share it by their repeats.
  get candidateCeiling(): Money {
    const { ceiling } = this.state.threshold;

    return this.needsOwnBaseline
      ? ceiling.scaled(this.state.repeats, this.sharedRepeats)
      : ceiling;
  }

  get baselineCeiling(): Money {
    return this.state.threshold.ceiling.scaled(
      this.baselineRepeats,
      this.sharedRepeats,
    );
  }

  // The share of its ceiling a run without a price is charged, over this many runs of the change or of its baseline.
  candidateUnpricedRunIn(runs: number): Money {
    return this.candidateCeiling.scaled(1, Math.max(runs, 1));
  }

  baselineUnpricedRunIn(runs: number): Money {
    return this.baselineCeiling.scaled(1, Math.max(runs, 1));
  }

  private get sharedRepeats(): number {
    return this.state.repeats + this.baselineRepeats;
  }

  get scoringPinnedToLive(): readonly ScoringField[] {
    return this.state.scoringPinnedToLive;
  }

  get createdAt(): Date {
    return this.state.createdAt;
  }

  get version(): number {
    return this.state.version;
  }

  supersedes(earlier: ReplayCheck): boolean {
    return (
      this.ref.pullRequest !== null &&
      earlier.ref.pullRequest === this.ref.pullRequest &&
      earlier.station.stationId.equals(this.station.stationId) &&
      !earlier.change.equals(this.change) &&
      earlier.createdAt < this.createdAt
    );
  }

  // Two plans of one commit can change the same station, each with a check of its own.
  isOfCommit({ commit }: PlannedRef): boolean {
    return commit !== null && this.state.ref.commit === commit;
  }

  // Whether, for the push that asks, a later push took its place, or will as soon as the start of that push's check is heard. It then answers no push of its change any more. What a person stopped stays the answer, and so does what only another plan of the asking commit replaced: else the two would replace each other each time their jobs run again.
  wasReplacedAmong(
    ofPullRequest: readonly ReplayCheck[],
    asking: PlannedRef,
    standing: CheckStanding,
  ): boolean {
    const { result, replay } = standing;

    if (this.wasStopped) {
      return false;
    }

    const isOfOtherPush = ofPullRequest.some(
      (each) => each.supersedes(this) && !each.isOfCommit(asking),
    );

    if (result === 'undecided') {
      const wasSuperseded = replay
        ? replay.stoppedBecause === 'superseded' ||
          this.wasReplacedAfter(replay)
        : this.wasSuperseded;

      return wasSuperseded && isOfOtherPush;
    }

    return this.givesWay(standing) && result === 'running' && isOfOtherPush;
  }

  get baseline(): BaselineStatus {
    return this.state.baseline;
  }

  get seed(): ReplayId | null {
    return this.state.reused?.seed ?? null;
  }

  get needsOwnBaseline(): boolean {
    return this.state.reused === null;
  }

  runSubsetIn(setRuns: readonly RunId[]): readonly RunId[] | null {
    const { reused } = this.state;

    return reused ? setRuns.filter((run) => !reused.covers(run)) : null;
  }

  pairwiseReferenceFor(ownBaseline: ReplayId | null): ReplayId | null {
    return this.seed ?? ownBaseline;
  }

  stopsItsReplayOn(result: CheckResult): boolean {
    return result === 'failed';
  }

  get awaitsBaseline(): boolean {
    return this.state.baseline === 'awaiting';
  }

  measuresAgainst(live: StationHashes | null): boolean {
    return live?.scoresAs(this.state.liveHashes) ?? false;
  }

  wantsBaselineFor(checked: Replay): boolean {
    return !this.endedEarly && !checked.wasStopped;
  }

  // Whether a baseline may still start for it, however late that was asked for. Once it found one, it takes no other, also when that one was stopped or is gone. Only one from before the check may be replaced: it can have ended without a result, and then the check would never be decided.
  stillNeedsBaseline(checked: Replay, ofSet: readonly Replay[]): boolean {
    if (!this.wantsBaselineFor(checked)) {
      return false;
    }
    if (this.awaitsBaseline) {
      return true;
    }

    const found = baselineFor(
      this.baselinesAmong(ofSet, checked),
      this.state.liveHashes.scoring,
      checked.originals,
      this.baselineRepeats,
    );

    return (
      this.state.baseline === 'found' &&
      found !== null &&
      found.startedAt < this.createdAt
    );
  }

  get stoppedAt(): Date | null {
    return this.state.stoppedAt;
  }

  get wasStopped(): boolean {
    return this.state.stoppedAt !== null;
  }

  get supersededAt(): Date | null {
    return this.state.supersededAt;
  }

  get wasSuperseded(): boolean {
    return this.state.supersededAt !== null;
  }

  // Ended before its replays decided it, so nothing starts for it any more. Should a replay of a superseded check run all the same, as a server of an earlier version may start it during a deploy, that replay decides and stops as any other.
  get endedEarly(): boolean {
    return this.wasStopped || this.wasSuperseded;
  }

  // Replaced once its replay had ended, so nothing decides it any more. A replay that ended later ran all the same, and decides it.
  wasReplacedAfter(replay: Pick<Replay, 'endedAt'> | null): boolean {
    const { supersededAt } = this.state;
    const endedAt = replay?.endedAt ?? null;

    return supersededAt !== null && endedAt !== null && endedAt < supersededAt;
  }

  // The baselines it may measure against: once a person stopped it, only those that started before, so a later check's baseline never reopens it. Replaced while it had none, it takes none. One that was stopped before its own replay started is none of them.
  baselinesAmong<T extends MeasuredBaseline>(
    replays: readonly T[],
    own: OwnReplay | null,
  ): readonly T[] {
    const { stoppedAt } = this.state;

    if (stoppedAt === null && this.wasReplacedAfter(own)) {
      return [];
    }

    return replays.filter(
      (each) =>
        (stoppedAt === null || each.startedAt <= stoppedAt) &&
        (each.current !== 'stopped' ||
          own === null ||
          each.startedAt >= own.startedAt ||
          (own.pairwiseReferenceId?.equals(each.id) ?? false)),
    );
  }

  // Stopped while the baseline it started for itself runs on, as another running check measures against it.
  leftBaselineRunning(baseline: Replay | null): boolean {
    return (
      this.wasStopped &&
      this.needsOwnBaseline &&
      (baseline?.baseline ?? false) &&
      (baseline?.isStoppable ?? false)
    );
  }

  // Whether this check could be a reason to keep the baseline running at all: it did not end early, and it measures against a baseline of its own that is scored as this one.
  mayKeepRunning(baseline: Replay): boolean {
    return (
      !this.endedEarly &&
      this.needsOwnBaseline &&
      baseline.scoringHash === this.state.liveHashes.scoring
    );
  }

  // Whether this check is a reason to keep a baseline running: it is running and measures against it. A stopped check never is.
  keepsRunning(
    baseline: Replay,
    measured: {
      readonly result: CheckResult;
      readonly baseline: Replay | null;
    },
  ): boolean {
    return (
      this.mayKeepRunning(baseline) &&
      measured.result === 'running' &&
      (measured.baseline?.id.equals(baseline.id) ?? false)
    );
  }

  recordBaseline(): ReplayCheck {
    return this.withBaseline('found');
  }

  markBaselineUnavailable(): ReplayCheck {
    return this.withBaseline('unavailable');
  }

  settleReusedBaseline(evidence: ReusedEvidence): ReplayCheck {
    if (!this.state.reused) {
      return this;
    }
    if (!evidence.seed || !evidence.reused) {
      return this.markBaselineUnavailable();
    }

    return evidence.own ? this.recordBaseline() : this;
  }

  // A later check of its pull request replaced it while no replay of its own ran. One that runs stops instead and says so.
  superseded(at: Date): ReplayCheck {
    if (this.endedEarly) {
      return this;
    }

    const superseded = this.markBaselineUnavailable().with({
      supersededAt: at,
    });

    superseded.record(
      new ReplayCheckStopRequested(
        this.id,
        this.teamId,
        ConfigurationChange.updated(
          this.whatChanged,
          ChangeActor.spotlight(this.workspaceId),
        ),
      ),
    );

    return superseded;
  }

  /**
   * A later push of its pull request took its place. Its replay stops, or
   * never starts, and so does a baseline that has not started. Once its
   * replay ended and a baseline started, the check goes on: only that
   * baseline is still paid for, and a later check measures against it too.
   */
  replaced(standing: CheckStanding, at: Date): ReplacedCheck {
    const { replay } = standing;

    if (!this.givesWay(standing)) {
      return { check: this, replay: null };
    }
    if (replay?.isStoppable) {
      return { check: this, replay };
    }

    // After its replay ended, also when the clock of the server that ended it is ahead.
    const ended = replay?.endedAt ? replay.endedAt.getTime() + 1 : 0;

    return {
      check: this.superseded(new Date(Math.max(ended, at.getTime()))),
      replay: null,
    };
  }

  // It answers the newest push again while a later push could still stop it. Saved once more, it shows a request that read the head before that it must look again.
  answeredAgain(standing: CheckStanding): ReplayCheck {
    return this.givesWay(standing) ? this.with({}) : this;
  }

  checks(change: CheckedChange): boolean {
    return change.equals(this.change);
  }

  // Whether the check of a later push would stop it.
  givesWay({ result, replay, baseline }: CheckStanding): boolean {
    if (!this.state.replayId) {
      return false;
    }

    return replay
      ? replay.isStoppable || (result === 'running' && baseline === null)
      : !this.endedEarly;
  }

  /**
   * A stop ends the check: it stops the check's own replay, and the baseline
   * it started for itself unless another running check measures against it.
   * That baseline then runs on for the other check, and only this check's
   * own runs stop.
   */
  stop(stopping: CheckStopping, by: ChangeActor, at: Date): StoppedCheck {
    const { result, replay, baseline } = stopping;
    const ownBaseline =
      baseline && this.needsOwnBaseline && baseline.baseline ? baseline : null;
    const keptBaseline =
      (ownBaseline?.isStoppable ?? false) && stopping.baselineMeasuredByOthers;
    const replays = [replay, keptBaseline ? null : ownBaseline].filter(
      (each): each is Replay => each?.isStoppable ?? false,
    );
    const awaiting = result === 'running' && this.awaitsBaseline;

    if (
      this.wasStopped ||
      result === 'passed' ||
      result === 'failed' ||
      (result === 'undecided' && replays.length === 0)
    ) {
      throw new ReplayCheckUnstoppableError(this.id.value, 'ended');
    }
    if (replays.length === 0 && !awaiting && !keptBaseline) {
      throw new ReplayCheckUnstoppableError(
        this.id.value,
        this.state.replayId ? 'judging' : 'not-its-own',
      );
    }

    const stopped = (awaiting ? this.markBaselineUnavailable() : this).with({
      stoppedAt: at,
    });

    stopped.record(
      new ReplayCheckStopRequested(
        this.id,
        this.teamId,
        ConfigurationChange.updated(this.whatChanged, by),
      ),
    );

    return { check: stopped, replays, keptBaseline };
  }

  private get whatChanged() {
    return {
      resource: 'replay-check' as const,
      id: this.id.value,
      key: this.ref.label ?? this.id.value,
    };
  }

  private withBaseline(baseline: BaselineStatus): ReplayCheck {
    return this.state.baseline === 'awaiting' ? this.with({ baseline }) : this;
  }

  reusableFor(
    change: CheckedChange,
    setId: ReplaySetId,
    setEntries: SetEntriesDigest,
    threshold: ReplayThreshold,
    repeats: number,
    result: CheckResult,
    ref: PlannedRef,
    reused: ReusedReplays | null,
  ): boolean {
    return (
      (reused === null || (this.state.reused?.equals(reused) ?? false)) &&
      change.equals(this.change) &&
      setId.equals(this.state.setId) &&
      setEntries === this.state.setEntries &&
      threshold.equals(this.state.threshold) &&
      repeats === this.state.repeats &&
      REUSABLE.includes(result) &&
      (result !== 'running' || this.mayBeSharedWith(ref))
    );
  }

  /**
   * Whether the line now gives more than the ceiling that left this check
   * undecided, so asking for it again starts a new one. A ceiling Spotlight
   * sizes moves with its prices, so only a written one counts as raised.
   */
  outgrownBy(
    line: ReplayThreshold,
    ended: {
      readonly because: UndecidedBecause | null;
      readonly baseline: Replay | null;
    },
  ): boolean {
    const { ceiling } = this.state.threshold;
    const spent =
      ended.because === 'over-ceiling' ||
      (ended.because === 'baseline-unfinished' &&
        this.needsOwnBaseline &&
        ended.baseline?.current === 'ceiling-reached');

    return (
      spent &&
      !line.ceilingSized &&
      ceiling.isWithin(line.ceiling) &&
      !ceiling.equals(line.ceiling)
    );
  }

  private mayBeSharedWith(ref: PlannedRef): boolean {
    const { pullRequest } = this.state.ref;

    return pullRequest === null || pullRequest === ref.pullRequest;
  }

  delete(): ReplayCheck {
    return this.copied(this.state, true);
  }

  private with(part: Partial<State>): ReplayCheck {
    return this.copied({ ...this.state, ...part }, this.isDeleted);
  }

  private copied(state: State, isDeleted: boolean): ReplayCheck {
    const next = new ReplayCheck(state, isDeleted);

    next.inheritEvents(this);

    return next;
  }
}
