import type { ReplayedStation } from '@replays/domain/aggregates/replay-set.aggregate';
import { ReplayEntry } from '@replays/domain/entities/replay-entry.entity';
import { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import { ReplayCeilingReached } from '@replays/domain/events/replay-ceiling-reached.event';
import { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { ReplayJudgingRequested } from '@replays/domain/events/replay-judging-requested.event';
import { ReplayLetGoOfSet } from '@replays/domain/events/replay-let-go-of-set.event';
import { ReplayRecheckRequested } from '@replays/domain/events/replay-recheck-requested.event';
import { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import { ReplayResumed } from '@replays/domain/events/replay-resumed.event';
import { ReplaySideBySideJudgingRequested } from '@replays/domain/events/replay-side-by-side-judging-requested.event';
import { ReplaySpendChanged } from '@replays/domain/events/replay-spend-changed.event';
import { ReplayStarted } from '@replays/domain/events/replay-started.event';
import { ReplayStopRequested } from '@replays/domain/events/replay-stop-requested.event';
import { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { NotACalibrationError } from '@replays/domain/exceptions/not-a-calibration.error';
import { ReplayEndedError } from '@replays/domain/exceptions/replay-ended.error';
import { REPLAY_LIFECYCLE } from '@replays/domain/lifecycles/replay.lifecycle';
import { VALID_BASELINE_STATES } from '@replays/domain/services/baseline';
import type { CalibrationResume } from '@replays/domain/services/calibration-resume';
import type { Scoring } from '@replays/domain/services/entry-result';
import type { JudgingNotAsked } from '@replays/domain/services/judging-request';
import type {
  OracleAnswer,
  OracleAnswered,
} from '@replays/domain/services/oracle-answer';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { DispatchPool } from '@replays/domain/value-objects/dispatch-pool.vo';
import type { Unjudged } from '@replays/domain/value-objects/entry-judging.vo';
import type { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import type {
  PairVerdict,
  Unpaired,
} from '@replays/domain/value-objects/entry-pairing.vo';
import { HealthSampleGroup } from '@replays/domain/value-objects/health-sample-group.vo';
import type { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import {
  type ClaimMarking,
  type ClaimMarks,
  ONE_CLAIM_MARK,
} from '@replays/domain/value-objects/judging-attempt';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { OracleReference } from '@replays/domain/value-objects/oracle-reference.vo';
import { PairingReference } from '@replays/domain/value-objects/pairing-reference.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import {
  ReplayOutcome,
  spendOf,
  spentIn,
} from '@replays/domain/value-objects/replay-outcome.vo';
import {
  isValidRepeatCount,
  MAX_REPEATS,
  PAIRED_REPEATS,
} from '@replays/domain/value-objects/replay-repeats';
import type { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayStartDetail } from '@replays/domain/value-objects/replay-start-detail.vo';
import type {
  ReplayEndState,
  ReplayState,
} from '@replays/domain/value-objects/replay-state';
import {
  haltingCause,
  type ReplayStopCause,
} from '@replays/domain/value-objects/replay-stop-cause';
import type { ReplayedCandidate } from '@replays/domain/value-objects/replayed-candidate.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { RunComparison } from '@replays/domain/value-objects/run-comparison';
import type { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import type { RunJudging } from '@replays/domain/value-objects/run-judging';
import type { ScoringHash } from '@replays/domain/value-objects/scoring-hash.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SetSnapshot } from '@replays/domain/value-objects/set-snapshot.vo';
import { SkippedHook } from '@replays/domain/value-objects/skipped-hook.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import {
  JUDGED_BEFORE_TEAM_JUDGES,
  type TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import type { UnreplayableReason } from '@replays/domain/value-objects/unreplayable-reason';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface ReplayStop {
  readonly at: Date;
  readonly because: ReplayStopCause | null;
}

interface ReplayEnd {
  readonly endedAt: Date;
  readonly stop: ReplayStop | null;
}

export type ReplayStage = StateOf<
  ReplayState,
  {
    queued: Record<never, never>;
    running: Record<never, never>;
    finished: ReplayEnd;
    stopped: ReplayEnd & { readonly stop: ReplayStop };
    'ceiling-reached': ReplayEnd;
    // Since when it waits for its budget to allow the rest.
    paused: { readonly pausedAt: Date };
  }
>;

type DispatchingStage = Extract<
  ReplayStage,
  { readonly kind: 'queued' | 'running' }
>;

const isDispatchingStage = (stage: ReplayStage): stage is DispatchingStage =>
  stage.kind === 'queued' || stage.kind === 'running';

type EndStage = Exclude<
  ReplayStage,
  { readonly kind: 'queued' | 'running' | 'paused' }
>;

const isEndStage = (stage: ReplayStage): stage is EndStage =>
  !isDispatchingStage(stage) && stage.kind !== 'paused';

interface State {
  readonly id: ReplayId;
  readonly station: ReplayedStation;
  readonly setId: ReplaySetId;
  readonly candidateId: CandidateId;
  readonly liveCandidate: boolean;
  readonly baseline: boolean;
  readonly checked: boolean;
  readonly rubricVersion: RubricVersion | null;
  readonly scoringHash: ScoringHash;
  // The team judge it was started under, whose verdicts alone count for it; null for a replay from before team judges.
  readonly judgedBy: string | null;
  readonly ceiling: Money;
  // The part of the ceiling kept for judging its runs, outside a search (R10-21); runs spend the rest.
  readonly judgingPart: Money;
  readonly unpricedRate: Money | null;
  // A run's price as the plan a person started it on showed it; null when none did.
  readonly plannedRate: Money | null;
  readonly runSubset: readonly RunId[] | null;
  readonly answers: readonly OracleAnswered[] | null;
  readonly repeats: number;
  readonly calibration: boolean;
  readonly referenceReplayId: ReplayId | null;
  readonly pairwiseReferenceId: ReplayId | null;
  readonly searchId: SearchId | null;
  // The claim of the pattern its search aims at, which the judge marks on each run besides judging it.
  readonly patternClaim: string | null;
  // How many times the judge marks that claim on each run, as its search asks; none without a claim.
  readonly claimMarks: ClaimMarks | null;
  // The replay whose calibration reading this one grows with more of the set's tasks.
  readonly grows?: ReplayId | null;
  readonly stage: ReplayStage;
  readonly entries: readonly ReplayEntry[];
  readonly startedAt: Date;
  readonly version: number;
}

const STOPPED_BEFORE_JUDGING: Unjudged = 'stopped-before-judging';

const ENDED_EARLY = [
  'stopped',
  'ceiling-reached',
] as const satisfies readonly ReplayState[];

const PAIRING_STATE = 'finished' satisfies ReplayState;

const OTHER_RUBRIC: Unpaired = 'other-rubric';

// The entries of the given tasks first, in the order given, then the others in the set's order.
const firstOf = (
  entries: readonly ReplaySetEntry[],
  tasks: readonly TaskId[],
): readonly ReplaySetEntry[] => {
  const rankOf = (entry: ReplaySetEntry): number => {
    const at = tasks.findIndex((task) => task.equals(entry.taskId));

    return at === -1 ? tasks.length : at;
  };

  return [...entries].sort((one, other) => rankOf(one) - rankOf(other));
};

const repeatsOf = (
  entries: readonly ReplaySetEntry[],
  repeats: number,
): readonly ReplayEntry[] =>
  Array.from({ length: repeats }, (_, index) => index + 1).flatMap((repeat) =>
    entries.map((each, at) =>
      ReplayEntry.waiting({
        position: (repeat - 1) * entries.length + at,
        original: each.runId,
        taskId: each.taskId,
        repeat,
      }),
    ),
  );

export interface WantedBaseline {
  readonly id: ReplayId;
  readonly candidate: ReplayedCandidate;
  readonly ceiling: Money;
  // The part of that ceiling kept for judging the baseline's runs.
  readonly judgingPart?: Money;
  readonly repeats: number;
}

export interface OracleTerms {
  readonly answers: readonly OracleAnswered[];
  readonly against: OracleReference;
  readonly live: ReplayedCandidate;
}

/** The question a set asks of its replays, and the one it asks of each run's. */
export interface AskedQuestions {
  readonly referenceQuestion: ReferenceQuestion;
  referenceOf(
    run: RunId,
  ): { readonly question: ReferenceQuestion | null } | undefined;
}

export class Replay extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static start(input: {
    id: ReplayId;
    set: SetSnapshot;
    candidate: ReplayedCandidate;
    // The team's judge, which can judge: no replay starts while judging is held, so nothing is spent unjudged.
    judge: TeamJudge;
    baseline: boolean;
    ceiling: Money;
    at: Date;
    by: ChangeActor;
    wanting?: WantedBaseline | null;
    runSubset?: readonly RunId[];
    repeats?: number;
    calibration?: boolean;
    oracle?: OracleTerms;
    pairwiseReferenceId?: ReplayId | null;
    searchId?: SearchId;
    unpricedRate?: Money;
    plannedRate?: Money | null;
    // The part of the ceiling kept for judging its runs; a search keeps its own.
    judgingPart?: Money;
    // Tasks to replay before the others, in this order, as a search's are.
    firstTasks?: readonly TaskId[];
    patternClaim?: string | null;
    claimMarks?: ClaimMarks | null;
    grows?: ReplayId | null;
  }): Replay {
    const { set } = input;
    const wanting = input.wanting ?? null;
    const oracle = input.oracle ?? null;
    const answers = oracle ? [...oracle.answers] : null;
    const runSubset =
      answers?.map((each) => each.run) ?? input.runSubset ?? null;
    const repeats = input.repeats ?? 1;
    const calibration = input.calibration ?? false;
    const referenceReplayId = oracle?.against.id ?? null;
    const pairwiseReferenceId = wanting
      ? wanting.id
      : (input.pairwiseReferenceId ?? null);

    set.stillAtItsStation();

    if (set.entries.length === 0) {
      throw new InvalidReplayError('must replay at least one run');
    }
    if (!input.candidate.isFor(set.station.stationId)) {
      throw new InvalidReplayError(
        'candidate must be for the replay set’s station',
      );
    }
    if (input.baseline && !input.candidate.isLive) {
      throw new InvalidReplayError('can be a baseline only of the live config');
    }
    if (
      wanting &&
      (input.baseline ||
        !wanting.candidate.isLive ||
        !wanting.candidate.isFor(set.station.stationId) ||
        !isValidRepeatCount(wanting.repeats))
    ) {
      throw new InvalidReplayError(
        'cannot both be a baseline and want one, and wants one only of the live config on terms a baseline may have',
      );
    }
    if (runSubset && (input.baseline || wanting)) {
      throw new InvalidReplayError(
        'must replay the whole set when it is or wants a baseline',
      );
    }
    if (!isValidRepeatCount(repeats)) {
      throw new InvalidReplayError(`repeats must be from 1 to ${MAX_REPEATS}`);
    }
    if (
      input.candidate.isOracle !== (oracle !== null) ||
      (oracle &&
        (input.runSubset !== undefined ||
          input.baseline ||
          wanting ||
          calibration ||
          input.pairwiseReferenceId ||
          input.searchId !== undefined ||
          !Replay.comparesOracles(oracle, {
            set,
            id: input.id,
            candidate: input.candidate,
            ceiling: input.ceiling,
            repeats,
          })))
    ) {
      throw new InvalidReplayError(
        'handed the answer must replay some runs of the set against a finished whole-set replay of it, outside a search or after a calibrating search seed, never side by side',
      );
    }
    if (
      pairwiseReferenceId &&
      (input.baseline ||
        calibration ||
        pairwiseReferenceId.equals(input.id) ||
        (wanting !== null &&
          input.pairwiseReferenceId &&
          !input.pairwiseReferenceId.equals(wanting.id)))
    ) {
      throw new InvalidReplayError(
        'cannot be compared side by side as a baseline or calibration',
      );
    }
    if (
      input.judgingPart &&
      (input.searchId !== undefined ||
        !input.judgingPart.sameCurrencyAs(input.ceiling) ||
        !input.judgingPart.isWithin(input.ceiling))
    ) {
      throw new InvalidReplayError(
        'keeps a part of its ceiling for judging only outside a search, within the ceiling',
      );
    }
    if ((input.patternClaim ?? null) !== null && input.searchId === undefined) {
      throw new InvalidReplayError(
        'has the judge mark a pattern claim only as part of a search',
      );
    }
    if (calibration && (!input.candidate.isLive || runSubset || repeats < 2)) {
      throw new InvalidReplayError(
        'calibration must replay the live config, every run more than once',
      );
    }
    if (
      input.grows &&
      (!input.candidate.isLive ||
        !input.runSubset ||
        repeats < 2 ||
        input.baseline ||
        wanting ||
        calibration ||
        oracle ||
        input.pairwiseReferenceId ||
        input.searchId !== undefined ||
        input.grows.equals(input.id))
    ) {
      throw new InvalidReplayError(
        'growing a calibration must replay part of the set by the live config, every run more than once, outside a search',
      );
    }
    if (
      runSubset &&
      (runSubset.length === 0 ||
        runSubset.some(
          (run, place) =>
            !set.includes(run) ||
            runSubset.findIndex((other) => other.equals(run)) !== place,
        ))
    ) {
      throw new InvalidReplayError(
        'of part of a set must replay each chosen run once',
      );
    }

    const started = new Replay({
      id: input.id,
      station: set.station,
      setId: set.id,
      candidateId: input.candidate.id,
      liveCandidate: input.candidate.isLive,
      baseline: input.baseline,
      checked: input.candidate.checksChanges,
      rubricVersion: input.candidate.rubricVersion,
      scoringHash: input.candidate.scoringHash,
      judgedBy: input.judge.identity,
      ceiling: input.ceiling,
      judgingPart: input.judgingPart ?? Money.none(input.ceiling.currency),
      unpricedRate: input.unpricedRate ?? null,
      plannedRate: input.plannedRate?.sameCurrencyAs(input.ceiling)
        ? input.plannedRate
        : null,
      runSubset: runSubset && [...runSubset],
      answers,
      repeats,
      calibration,
      referenceReplayId,
      pairwiseReferenceId,
      searchId: input.searchId ?? null,
      patternClaim: input.patternClaim ?? null,
      claimMarks:
        (input.patternClaim ?? null) === null
          ? null
          : (input.claimMarks ?? ONE_CLAIM_MARK),
      grows: input.grows ?? null,
      stage: { kind: 'queued' },
      entries: repeatsOf(
        firstOf(
          set.entries.filter(
            (each) =>
              !runSubset || runSubset.some((run) => run.equals(each.runId)),
          ),
          input.firstTasks ?? [],
        ),
        repeats,
      ),
      startedAt: input.at,
      version: 0,
    });

    started.record(
      new ReplayStarted(
        input.id,
        set.teamId,
        ConfigurationChange.created(
          started.whatChanged,
          input.by,
          ReplayStartDetail.of({
            setId: set.id,
            candidateId: input.candidate.id,
            baseline: input.baseline,
            ceiling: input.ceiling,
            repeats,
            calibration,
          }),
        ),
      ),
    );

    if (wanting) {
      started.record(
        new ReplayBaselineRequested(
          input.id,
          set.workspaceId,
          set.id,
          wanting.id,
          wanting.candidate.id,
          wanting.ceiling,
          input.unpricedRate ?? null,
          repeats,
          wanting.repeats,
          [...(input.firstTasks ?? [])],
          wanting.judgingPart ?? null,
        ),
      );
    }

    return started;
  }

  private static comparesOracles(
    { against, live }: OracleTerms,
    oracle: {
      set: SetSnapshot;
      id: ReplayId;
      candidate: ReplayedCandidate;
      ceiling: Money;
      repeats: number;
    },
  ): boolean {
    const { set, id, candidate } = oracle;

    return (
      live.isLive &&
      against.candidateId.equals(live.id) &&
      live.basedOn.equals(candidate.basedOn) &&
      against.scoringHash === candidate.scoringHash &&
      against.repeats === oracle.repeats &&
      oracle.ceiling.isWithin(against.ceiling) &&
      against.setId.equals(set.id) &&
      !against.id.equals(id) &&
      against.wholeSetOutsideSearch &&
      against.finished
    );
  }

  static rehydrate(state: State): Replay {
    const consistent =
      state.entries.length > 0 &&
      isValidRepeatCount(state.repeats) &&
      (state.answers === null) === (state.referenceReplayId === null) &&
      (state.answers === null || state.runSubset !== null) &&
      (!state.baseline || state.runSubset === null) &&
      (!(state.baseline || state.calibration) || state.liveCandidate) &&
      !(state.liveCandidate && state.answers !== null) &&
      (state.patternClaim === null || state.searchId !== null) &&
      (state.patternClaim === null) === (state.claimMarks === null) &&
      state.entries.every(
        (each) =>
          each.claimJudgings.length === 0 ||
          each.claimJudgings.length === state.claimMarks,
      ) &&
      (!state.grows ||
        (state.liveCandidate &&
          state.runSubset !== null &&
          state.searchId === null &&
          state.repeats >= 2));

    if (!consistent) {
      throw new InconsistentStateError(
        'replay',
        'breaks a rule of how a replay starts or ends',
      );
    }

    return new Replay(state);
  }

  get id(): ReplayId {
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

  get setId(): ReplaySetId {
    return this.state.setId;
  }

  get candidateId(): CandidateId {
    return this.state.candidateId;
  }

  get baseline(): boolean {
    return this.state.baseline;
  }

  get liveCandidate(): boolean {
    return this.state.liveCandidate;
  }

  // A replay outside a search pays for its runs and judging them from its own ceiling (R10-21): a calibration, a check's replays and their baselines.
  get spendsOwnCeiling(): boolean {
    return this.state.searchId === null;
  }

  // A replay of the live config outside a search that is no baseline reads the station's calibration or judge; the line's month counts every judging of it (DOP-77), as monthJudgingOf says.
  get calibratesOutsideSearch(): boolean {
    return (
      this.state.liveCandidate &&
      !this.state.baseline &&
      this.state.searchId === null
    );
  }

  get servesAsBaseline(): boolean {
    return (
      this.state.baseline &&
      (VALID_BASELINE_STATES as readonly ReplayState[]).includes(
        this.state.stage.kind,
      )
    );
  }

  get isHealthSample(): boolean {
    const outsideSearch =
      this.state.searchId === null || this.state.calibration;

    return (
      outsideSearch &&
      (this.isOracle ||
        (this.state.liveCandidate &&
          this.state.stage.kind === 'finished' &&
          this.state.runSubset === null))
    );
  }

  get healthSampleGroup(): HealthSampleGroup | null {
    if (!this.isHealthSample) {
      return null;
    }

    const { liveCandidate, calibration, repeats } = this.state;

    return HealthSampleGroup.of({ live: liveCandidate, calibration, repeats });
  }

  get sampledAt(): Date {
    return this.endedAt ?? this.state.startedAt;
  }

  get asPairingReference(): PairingReference {
    return PairingReference.of({
      id: this.state.id,
      rubricVersion: this.state.rubricVersion,
      scoring: this.scoring,
      entries: this.state.entries,
    });
  }

  get asOracleReference(): OracleReference {
    return OracleReference.of({
      id: this.state.id,
      setId: this.state.setId,
      candidateId: this.state.candidateId,
      scoringHash: this.state.scoringHash,
      repeats: this.state.repeats,
      ceiling: this.state.ceiling,
      wholeSetOutsideSearch: this.isOracleReference,
      finished: this.state.stage.kind === 'finished',
    });
  }

  get checked(): boolean {
    return this.state.checked;
  }

  get rubricVersion(): RubricVersion | null {
    return this.state.rubricVersion;
  }

  get scoringHash(): ScoringHash {
    return this.state.scoringHash;
  }

  /** The judge whose verdicts alone count for the replay; a judging of its runs asks no other. */
  get judgedBy(): string {
    return this.state.judgedBy ?? JUDGED_BEFORE_TEAM_JUDGES;
  }

  // Its verdicts rank nothing beside those of the judge given.
  wasJudgedByAnother(judge: TeamJudge): boolean {
    return this.judgedBy !== judge.identity;
  }

  get scoring(): Scoring {
    return { checks: this.state.checked };
  }

  get pairwiseReferenceId(): ReplayId | null {
    return this.state.pairwiseReferenceId;
  }

  // Only the config pull request of a search reads how changes compare side by side. A check's replay names the baseline it is measured against the same way, and orders no comparison with it.
  get pairs(): boolean {
    return (
      this.state.searchId !== null && this.state.pairwiseReferenceId !== null
    );
  }

  get takesPairings(): boolean {
    return this.state.stage.kind === PAIRING_STATE;
  }

  pairAgainst(
    reference: PairingReference,
    accepted: (original: RunId) => boolean,
  ): Replay {
    if (
      !this.pairs ||
      !this.takesPairings ||
      !this.state.pairwiseReferenceId?.equals(reference.id)
    ) {
      return this;
    }

    const otherRubric = reference.rubricVersion !== this.state.rubricVersion;
    const wanted: { run: RunId; other: RunId; original: RunId }[] = [];
    const entries = this.state.entries.map((entry) => {
      const theirs = reference.entryMatching(entry);
      const run = entry.run;
      const other = theirs?.run;

      if (
        !run ||
        !other ||
        !theirs.pairableFor(reference.scoring) ||
        !entry.wantsPairing(this.scoring) ||
        !accepted(entry.original)
      ) {
        return entry;
      }
      if (otherRubric) {
        return entry.pairingLeft(other, OTHER_RUBRIC);
      }

      wanted.push({ run, other, original: entry.original });
      return entry.pairingRequested(other);
    });
    if (entries.every((each, place) => each === this.state.entries[place])) {
      return this;
    }

    const requested = this.with({ entries });

    for (const each of wanted) {
      requested.record(
        new ReplaySideBySideJudgingRequested(
          this.id,
          this.workspaceId,
          this.state.candidateId,
          each.run,
          each.other,
          each.original,
        ),
      );
    }

    return requested;
  }

  pair(run: RunId, other: RunId, verdict: PairVerdict): Replay {
    return this.secondRound(run, (entry) => entry.paired(other, verdict));
  }

  recordPairingFailure(
    run: RunId,
    other: RunId,
    why: Unpaired,
    at: Date,
    by: ChangeActor,
  ): Replay {
    const recorded = this.secondRound(run, (entry) =>
      entry.pairingFailed(other, why),
    );

    return this.haltedBy(recorded, why, at, by);
  }

  get ceiling(): Money {
    return this.state.ceiling;
  }

  // While it dispatches, a higher ceiling in its currency lets it replay on; any other leaves it as it is.
  raisedTo(ceiling: Money): Replay {
    const was = this.state.ceiling;

    return this.isDispatching &&
      ceiling.sameCurrencyAs(was) &&
      !ceiling.isWithin(was)
      ? this.with({ ceiling })
      : this;
  }

  // The part of its ceiling kept for judging its runs.
  get judgingPart(): Money {
    return this.state.judgingPart;
  }

  // What its runs may spend: the ceiling but what it keeps for judging them.
  private get runCeiling(): Money {
    return this.judgingPart.leftUnder(this.state.ceiling);
  }

  get current(): ReplayState {
    return this.state.stage.kind;
  }

  get stage(): ReplayStage {
    return this.state.stage;
  }

  get runSubset(): readonly RunId[] | null {
    return this.state.runSubset;
  }

  get repeats(): number {
    return this.state.repeats;
  }

  get calibration(): boolean {
    return this.state.calibration;
  }

  // A calibration of the station started outside a search, by hand or to grow one.
  get isStationCalibration(): boolean {
    return (
      (this.state.calibration || this.grows !== null) &&
      this.calibratesOutsideSearch
    );
  }

  // A calibration of the station started outside a search, while it still replays or is paused at its ceiling.
  get calibratesOutsideSearchNow(): boolean {
    return this.isStationCalibration && (this.isDispatching || this.isPaused);
  }

  // A calibration of the station started outside a search, once it ended.
  get calibratedOutsideSearch(): boolean {
    return this.isStationCalibration && this.endedAt !== null;
  }

  // A person stops a calibration of the station; a search's replays stop only with their search, but for a seed it kept to calibrate.
  stopCalibration(at: Date, by: ChangeActor, keptBySearch = false): Replay {
    if (!this.isStationCalibration && !keptBySearch) {
      throw new NotACalibrationError(this.id.value);
    }

    return this.stop(at, by, 'requested');
  }

  get grows(): ReplayId | null {
    return this.state.grows ?? null;
  }

  get isOracleReference(): boolean {
    return (
      this.state.runSubset === null &&
      (this.state.searchId === null || this.state.calibration)
    );
  }

  get endedEarly(): boolean {
    return (ENDED_EARLY as readonly ReplayState[]).includes(
      this.state.stage.kind,
    );
  }

  // A replay of the answer settles a live replay while it goes or once it finished. One that ended early settles the live replay it answers, whatever the clocks of two servers say, and any that finished before it did, so news that comes late or again starts no second one.
  settlesOracleFor(live: Replay): boolean {
    return (
      !this.endedEarly ||
      this.referenceReplayId?.equals(live.id) === true ||
      (live.endedAt !== null &&
        this.endedAt !== null &&
        live.endedAt.getTime() <= this.endedAt.getTime())
    );
  }

  get isOracle(): boolean {
    return this.state.answers !== null;
  }

  answerTo(original: RunId): OracleAnswer | null {
    return (
      this.state.answers?.find((each) => each.run.equals(original))?.answer ??
      null
    );
  }

  get answers(): readonly OracleAnswered[] | null {
    return this.state.answers;
  }

  get referenceReplayId(): ReplayId | null {
    return this.state.referenceReplayId;
  }

  get reference(): ReplayId | null {
    return this.state.pairwiseReferenceId ?? this.state.referenceReplayId;
  }

  get searchId(): SearchId | null {
    return this.state.searchId;
  }

  get patternClaim(): string | null {
    return this.state.patternClaim;
  }

  get claimMarks(): ClaimMarks | null {
    return this.state.claimMarks;
  }

  // The claim the judge marks on each run, and how many times; none outside a pattern search.
  get claimMarking(): ClaimMarking | null {
    const { patternClaim, claimMarks } = this.state;

    return patternClaim === null || claimMarks === null
      ? null
      : { text: patternClaim, marks: claimMarks };
  }

  get entries(): readonly ReplayEntry[] {
    return this.state.entries;
  }

  get endedWithNothingToCompare(): boolean {
    return (
      this.state.stage.kind === 'finished' &&
      this.state.entries.every(
        (each) =>
          each.end === null ||
          (each.end.result === 'failed' &&
            each.tokens === null &&
            each.judging === null &&
            (each.checks === null || each.checks.state === 'absent')),
      )
    );
  }

  get startedAt(): Date {
    return this.state.startedAt;
  }

  get endedAt(): Date | null {
    return this.end?.endedAt ?? null;
  }

  get stoppedAt(): Date | null {
    return this.end?.stop?.at ?? null;
  }

  get wasStopped(): boolean {
    return this.stoppedAt !== null;
  }

  get stoppedBecause(): ReplayStopCause | null {
    return this.end?.stop?.because ?? null;
  }

  private get end(): ReplayEnd | null {
    const { stage } = this.state;

    return isEndStage(stage) ? stage : null;
  }

  get version(): number {
    return this.state.version;
  }

  // Its tasks in the order it replays them.
  get taskOrder(): readonly TaskId[] {
    return this.state.entries
      .filter((each) => each.repeat === 1)
      .map((each) => each.taskId);
  }

  get originals(): readonly RunId[] {
    return this.state.entries
      .filter((each) => each.repeat === 1)
      .map((each) => each.original);
  }

  get ranOriginals(): readonly RunId[] {
    const ran = this.state.entries.filter((each) => each.queued);

    return this.originals.filter((original) =>
      ran.some((each) => each.original.equals(original)),
    );
  }

  get spent(): Money {
    return spentIn(
      spendOf(this.state.entries.map((each) => each.spent)),
      this.state.ceiling.currency,
    );
  }

  outcome(): ReplayOutcome {
    const scoring = this.scoring;
    const checksOf = (checks: ChangeChecks | null) =>
      checks && { state: checks.state, pending: checks.pending };

    return ReplayOutcome.of({
      id: this.state.id,
      setId: this.state.setId,
      candidateId: this.state.candidateId,
      searchId: this.state.searchId,
      current: this.state.stage.kind,
      stoppedBecause: this.stoppedBecause,
      startedAt: this.state.startedAt,
      endedAt: this.endedAt,
      repeats: this.state.repeats,
      calibration: this.state.calibration,
      servesAsBaseline: this.servesAsBaseline,
      healthSampleGroup: this.healthSampleGroup,
      sampledAt: this.sampledAt,
      rubricVersion: this.state.rubricVersion,
      currency: this.state.ceiling.currency,
      runSubset: this.state.runSubset,
      referenceReplayId: this.state.referenceReplayId,
      pairwiseReferenceId: this.state.pairwiseReferenceId,
      originals: this.originals,
      entries: this.state.entries.map((each) => ({
        position: each.position,
        original: each.original,
        taskId: each.taskId,
        repeat: each.repeat,
        run: each.run,
        hasEnded: each.hasEnded,
        ending: each.ending,
        concluded: each.concludedFor(scoring),
        succeeded: each.succeeded,
        reasons: each.reasons,
        measures: each.measures && {
          steps: each.measures.steps,
          errors: each.measures.errors,
          ms: each.measures.ms,
          harnessCost: each.measures.harnessCost,
          meteredCalls: each.measures.metered.calls,
          meteredCost: each.measures.metered.cost,
          tokens: each.tokens,
        },
        verdict: each.verdict && { value: each.verdict.value },
        pair: each.pairing?.verdict?.outcome ?? null,
        secondJudging: each.secondJudging && {
          pending: each.secondJudging.pending,
        },
        judgeAgreed: each.judgeAgreed,
        claimShown: each.claimShown,
        claimMarking: each.claimMarking,
        checks: checksOf(each.checks),
        recheck: checksOf(each.recheck),
        checksFlipped: each.checksFlipped,
        spent: each.spent,
      })),
    });
  }

  get unpricedRate(): Money | null {
    return this.state.unpricedRate;
  }

  get plannedRate(): Money | null {
    return this.state.plannedRate;
  }

  // The part of its ceiling its runs may spend.
  get runsPart(): Money {
    return this.state.judgingPart.leftUnder(this.state.ceiling);
  }

  private unpricedIn(spent: ModelSpent): number {
    const ceiling = this.state.ceiling;

    return (
      spent.unpriced +
      spent.spends.filter((each) => !each.sameCurrencyAs(ceiling)).length
    );
  }

  // A run its task ran again after counts too: its runner's usage limit stopped it, but it may have spent (R10-36).
  get unpricedRuns(): number {
    return this.state.entries.reduce(
      (count, { runSpent, generationSpent, retried }) =>
        count +
        (runSpent ? this.unpricedIn(runSpent) : 0) +
        (generationSpent ? this.unpricedIn(generationSpent) : 0) +
        retried.reduce((sum, each) => sum + this.unpricedIn(each.spent), 0),
      0,
    );
  }

  get charged(): Money {
    const rate = this.state.unpricedRate;

    return rate
      ? this.spent.plus(rate.scaled(this.unpricedRuns, 1))
      : this.spent;
  }

  get measuredRuns(): number {
    return this.state.entries.filter((each) => each.runSpent !== null).length;
  }

  // Whether its ceiling counts all that a run that ended spent. A call that nobody could price, or one in another currency,
  // leaves the run without a price, however much is known of the rest. So does a harness that says 0, as one does that
  // knows no price of its model, or that told nothing before the run died, though its tool calls have a price.
  // A replay that charges a rate counts it for each call that nobody could price; a harness that says 0 adds nothing there.
  private isPriced({ measures }: ReplayEntry): boolean {
    if (measures === null) {
      return false;
    }

    const { ceiling, unpricedRate } = this.state;
    const { harnessCost, metered, spent } = measures;
    const costsMoney = spentIn(spent, ceiling.currency).amount > 0;
    const hasUnpriced = this.unpricedIn(spent) > 0;
    const harnessPriced =
      harnessCost === null ? metered.calls === 0 : harnessCost.amount > 0;

    return unpricedRate === null
      ? costsMoney && !hasUnpriced && harnessPriced
      : costsMoney || hasUnpriced;
  }

  // Until then its ceiling bounds none of its runs in flight.
  get hasPricedRun(): boolean {
    return this.state.entries.some((each) => this.isPriced(each));
  }

  // The runs that share what is spent, for the mean cost of one. Without a rate, those without a price would make the
  // others look cheaper. While none has a price, what is known of their cost is shared among all that ended.
  private get runsToAverageOver(): number {
    const priced = this.state.entries.filter((each) =>
      this.isPriced(each),
    ).length;

    return this.state.unpricedRate === null && priced > 0
      ? priced
      : this.measuredRuns;
  }

  /** Projects each run in flight, and one more, at the mean cost so far; no bound before a run is measured. */
  private fitsAnotherRun(inFlight: number): boolean {
    const runs = this.runsToAverageOver;
    const charged = this.charged;

    return (
      runs === 0 ||
      charged.plus(charged.scaled(inFlight + 1, runs)).isWithin(this.runCeiling)
    );
  }

  get occupying(): readonly ReplayEntry[] {
    return this.state.entries.filter((each) => each.occupiesARunner);
  }

  get runsInFlight(): readonly RunId[] {
    return this.occupying.flatMap((each) => (each.run ? [each.run] : []));
  }

  // A stop ends every run still going, also one that a cancellation missed before.
  get runsToCancel(): readonly RunId[] {
    return this.wasStopped ? this.runsInFlight : [];
  }

  // At its ceiling a run that a runner has finishes, unless the search it was for is wanted no more.
  runsToCancelIn(search: { readonly wantedNoMore: boolean }): readonly RunId[] {
    return search.wantedNoMore && this.current === 'ceiling-reached'
      ? this.runsInFlight
      : this.runsToCancel;
  }

  get awaitedJudgings(): readonly RunJudging[] {
    return this.state.entries.flatMap(({ run, awaitedJudgings }) =>
      run ? awaitedJudgings.map((judging) => ({ runId: run, judging })) : [],
    );
  }

  // Its runs whose comparison with another run is still to come.
  get awaitedComparisons(): readonly RunComparison[] {
    return this.state.entries.flatMap(({ run, pairing }) =>
      run && pairing?.pending
        ? [{ runId: run, otherRunId: pairing.otherRunId }]
        : [],
    );
  }

  get unconfirmed(): readonly ReplayEntry[] {
    return this.state.entries.filter((each) => each.isUnconfirmed);
  }

  get isDispatching(): boolean {
    return isDispatchingStage(this.state.stage);
  }

  get isStoppable(): boolean {
    return this.isDispatching || this.isPaused;
  }

  get isPaused(): boolean {
    return this.state.stage.kind === 'paused';
  }

  get pausedAt(): Date | null {
    const { stage } = this.state;

    return stage.kind === 'paused' ? stage.pausedAt : null;
  }

  // A calibration of the station outside a search pauses at its ceiling rather than end, so the runs it read are not thrown away.
  get pausesAtCeiling(): boolean {
    return this.isStationCalibration;
  }

  // A paused calibration, or one that ended at its ceiling before pausing existed, may resume once nothing of it is still in flight.
  get isResumable(): boolean {
    return (
      this.pausesAtCeiling &&
      REPLAY_LIFECYCLE.can('resume', this.state.stage.kind) &&
      this.occupying.length === 0 &&
      this.hasRest
    );
  }

  // Runs to take up again, or runs it has yet to conclude, such as one whose judging waits.
  private get hasRest(): boolean {
    return this.state.entries.some(
      (each) =>
        each.runsOnResume ||
        each.judgedOnResume ||
        !(each.hasEnded && each.concludedFor(this.scoring)),
    );
  }

  // The runs a resume replays: those waiting, and those its ceiling skipped or cancelled.
  // A calibration still to resume holds a judging its ceiling cannot pay for; any other replay ends it unjudged.
  get holdsJudgingAtCeiling(): boolean {
    return this.pausesAtCeiling && (this.isDispatching || this.isPaused);
  }

  // A calibration that pauses at its ceiling but was stopped: what its ceiling pays for still bounds its judging.
  get stoppedWhilePausing(): boolean {
    return this.pausesAtCeiling && this.wasStopped;
  }

  get runsLeft(): number {
    return this.state.entries.filter((each) => each.runsOnResume).length;
  }

  // The runs the judge already judged once.
  get judgedRuns(): number {
    return this.state.entries.filter((each) => each.verdict !== null).length;
  }

  /**
   * Takes a paused calibration up again under a ceiling that pays for the rest: the runs it skipped or cancelled run
   * again and the runs its ceiling left unjudged are judged, while every run it finished and judged stays.
   */
  resumed(input: {
    readonly at: Date;
    readonly ceiling: Money;
    readonly judgingPart: Money;
    readonly by: ChangeActor;
  }): Replay {
    const { ceiling, judgingPart } = input;

    if (!this.isResumable) {
      throw new InvalidReplayError(
        'resumes only as a paused calibration with nothing in flight',
      );
    }
    if (
      !ceiling.sameCurrencyAs(this.state.ceiling) ||
      !judgingPart.sameCurrencyAs(ceiling) ||
      !judgingPart.isWithin(ceiling)
    ) {
      throw new InvalidReplayError(
        'resumes under a ceiling in its currency that holds its judging part',
      );
    }

    const entries = this.state.entries.map((each) => each.resumed());
    const resumed = this.with({
      stage: {
        kind: REPLAY_LIFECYCLE.next('resume', this.state.stage.kind),
      },
      ceiling,
      judgingPart,
      entries,
    });

    for (const [place, entry] of this.state.entries.entries()) {
      const run = entry.run;

      if (
        run &&
        entry.judgedOnResume &&
        !itemAt(entries, place)?.judgedOnResume
      ) {
        resumed.record(
          new ReplayJudgingRequested(
            this.id,
            this.workspaceId,
            this.state.candidateId,
            run,
            entry.original,
          ),
        );
      }
    }
    resumed.record(
      new ReplayResumed(
        this.id,
        this.workspaceId,
        this.teamId,
        ConfigurationChange.updated(this.whatChanged, input.by),
      ),
    );

    return resumed;
  }

  /**
   * Takes a paused calibration up as its budget, config and judge now allow: resumed under the ceiling that pays for
   * the rest, ended when its config or judge changed so its reading never mixes them, or left as it is while it waits.
   * One that ended at its ceiling before pausing existed is only resumed, never ended again.
   */
  takenUp(resume: CalibrationResume, at: Date, by: ChangeActor): Replay {
    switch (resume.kind) {
      case 'resumes':
        return this.resumed({
          at,
          ceiling: resume.ceiling,
          judgingPart: resume.judgingPart,
          by,
        });
      case 'stale':
      case 'judge-changed':
        return this.isPaused
          ? this.stop(at, ChangeActor.spotlight(this.workspaceId), resume.kind)
          : this;
      case 'waits':
      case 'paused':
        return this;
    }
  }

  get isInProgress(): boolean {
    return this.isDispatching || this.occupying.length > 0;
  }

  get hasWaiting(): boolean {
    return (
      this.isDispatching && this.state.entries.some((each) => each.isWaiting)
    );
  }

  ran(run: RunId): boolean {
    return this.state.entries.some((each) => each.ranAs(run));
  }

  get dispatchPool(): DispatchPool {
    return this.state.searchId
      ? DispatchPool.ofSearch(this.state.searchId)
      : DispatchPool.ofTeam(this.state.station.teamId);
  }

  // The first two repeats of each task go out together, so a replay that its
  // ceiling stops early still pairs the tasks it reached.
  private get inDispatchOrder(): readonly ReplayEntry[] {
    const order = new Map(
      this.originals.map((each, at) => [each.value, at] as const),
    );
    const keyOf = (entry: ReplayEntry): readonly number[] => [
      entry.repeat <= PAIRED_REPEATS ? 0 : entry.repeat,
      order.get(entry.original.value) ?? 0,
      entry.repeat,
    ];

    return [...this.state.entries].sort((one, other) => {
      const [a, b] = [keyOf(one), keyOf(other)];

      return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    });
  }

  reserving(slots: readonly number[], runIds: () => RunId, now: Date): Replay {
    if (
      !REPLAY_LIFECYCLE.can('reserve', this.state.stage.kind) ||
      slots.length === 0
    ) {
      return this;
    }

    const free = [...slots];
    let occupying = this.occupying.length;
    const picked = new Map<number, number>();

    for (const each of this.inDispatchOrder) {
      const slot =
        each.isDueBy(now) && this.fitsAnotherRun(occupying)
          ? free.shift()
          : undefined;

      if (slot !== undefined) {
        occupying += 1;
        picked.set(each.position, slot);
      }
    }

    const entries = this.state.entries.map((each) => {
      const slot = picked.get(each.position);

      return slot === undefined ? each : each.reserved(runIds(), slot);
    });

    return free.length === slots.length
      ? this
      : this.with({
          entries,
          stage: {
            kind: REPLAY_LIFECYCLE.next('reserve', this.state.stage.kind),
          },
        });
  }

  confirm(
    run: RunId,
    fingerprint: StationFingerprint | null,
    at: Date,
  ): Replay {
    return this.changing(run, (entry) => entry.confirmed(fingerprint), at);
  }

  recordQueueFailure(run: RunId, at: Date): Replay {
    return this.changing(run, (entry) => entry.queueFailed(), at);
  }

  exhaust(run: RunId, at: Date): Replay {
    return this.changing(run, (entry) => entry.exhaust(), at);
  }

  cancel(run: RunId, at: Date): Replay {
    return this.changing(run, (entry) => entry.cancelled(), at);
  }

  unreplayable(run: RunId, reason: UnreplayableReason, at: Date): Replay {
    return this.changing(run, (entry) => entry.unreplayable(reason), at);
  }

  recordRunEnd(run: RunId, runEnd: RunEnd): Replay {
    return this.changing(run, (entry) => entry.ended(runEnd), runEnd.at);
  }

  skipHooks(
    run: RunId,
    attempt: number,
    skipped: readonly SkippedHook[],
  ): Replay {
    const entries = this.state.entries.map((each) =>
      each.ranAs(run) ? each.hooksSkipped(attempt, skipped) : each,
    );

    return entries.every((each, place) => each === this.state.entries[place])
      ? this
      : this.with({ entries });
  }

  get skippedHooks(): readonly SkippedHook[] {
    return SkippedHook.distinct(
      this.state.entries.flatMap((each) => each.skippedHooks),
    );
  }

  measure(run: RunId, measures: EntryMeasures, at: Date): Replay {
    return this.changing(run, (entry) => entry.measured(measures), at);
  }

  recordReview(
    run: RunId,
    checks: ChangeChecks,
    generation: ModelSpent | null,
    at: Date,
  ): Replay {
    return this.changing(
      run,
      (entry) => entry.reviewed(checks, generation, this.end !== null),
      at,
    );
  }

  recordVerdict(run: RunId, verdict: JudgeVerdict, at: Date): Replay {
    return this.changing(run, (entry) => entry.judged(verdict), at);
  }

  // The mark-th mark of the pattern claim on the run, from 0; the run concludes once every mark is in.
  recordClaimMark(
    run: RunId,
    mark: number,
    verdict: JudgeVerdict,
    at: Date,
  ): Replay {
    return this.changing(run, (entry) => entry.claimMarked(mark, verdict), at);
  }

  recordClaimMarkFailure(
    run: RunId,
    mark: number,
    why: Unjudged,
    at: Date,
  ): Replay {
    return this.changing(run, (entry) => entry.claimMarkFailed(mark, why), at);
  }

  recordJudgingFailure(
    run: RunId,
    why: Unjudged,
    at: Date,
    by: ChangeActor,
  ): Replay {
    const recorded = this.changing(
      run,
      (entry) => entry.judgingFailed(why),
      at,
    );

    return this.haltedBy(recorded, why, at, by);
  }

  // Spotlight could not ask the judge for anything on the run, as without an accepted change to compare with.
  recordJudgingNotAsked(run: RunId, why: JudgingNotAsked, at: Date): Replay {
    return this.changing(run, (entry) => entry.judgingNotAsked(why), at);
  }

  private haltedBy(
    recorded: Replay,
    why: Unjudged | Unpaired,
    at: Date,
    by: ChangeActor,
  ): Replay {
    const cause = haltingCause(why);

    return recorded !== this && cause !== null && recorded.isStoppable
      ? recorded.stop(at, by, cause)
      : recorded;
  }

  recordRejudgment(run: RunId, verdict: JudgeVerdict): Replay {
    return this.secondRound(run, (entry) => entry.rejudged(verdict));
  }

  recordRejudgingFailure(run: RunId, why: Unjudged): Replay {
    return this.secondRound(run, (entry) => entry.rejudgingFailed(why));
  }

  recheck(run: RunId, checks: ChangeChecks): Replay {
    return this.secondRound(run, (entry) => entry.rechecked(checks));
  }

  private secondRound(
    run: RunId,
    change: (entry: ReplayEntry) => ReplayEntry,
  ): Replay {
    const entries = this.state.entries.map((each) =>
      each.ranAs(run) ? change(each) : each,
    );

    return entries.every((each, place) => each === this.state.entries[place])
      ? this
      : this.with({ entries });
  }

  stop(at: Date, by: ChangeActor, because: ReplayStopCause): Replay {
    if (this.wasStopped || !(this.isInProgress || this.isPaused)) {
      throw new ReplayEndedError(this.id.value);
    }

    const { stage } = this.state;
    const stop: ReplayStop = { at, because };
    const toCancel = this.runsInFlight;
    const stopped = this.with({
      stage: isEndStage(stage)
        ? { ...stage, stop }
        : {
            kind: REPLAY_LIFECYCLE.next('stop', stage.kind),
            endedAt: at,
            stop,
          },
      entries: this.state.entries.map((each) =>
        each.skipped().scored(this.scoring),
      ),
    });

    stopped.record(
      new ReplayStopped(this.id, this.workspaceId, this.teamId, toCancel),
    );
    if (this.isDispatching || this.isPaused) {
      stopped.record(this.endedAs('stopped'));
    }
    stopped.record(
      new ReplayStopRequested(
        this.id,
        this.teamId,
        ConfigurationChange.updated(this.whatChanged, by),
      ),
    );

    return stopped;
  }

  delete(): Replay {
    const toCancel =
      this.isInProgress && !this.wasStopped ? this.runsInFlight : [];
    const deleted = new Replay(this.state, true);

    deleted.inheritEvents(this);
    deleted.record(
      new ReplayDeleted(this.id, this.workspaceId, this.teamId, toCancel),
    );
    if (this.isDispatching || this.isPaused) {
      deleted.record(this.endedAs('deleted'));
    }
    if (this.isInProgress) {
      deleted.record(this.letGoOfSet());
    }

    return deleted;
  }

  private letGoOfSet(): ReplayLetGoOfSet {
    return new ReplayLetGoOfSet(
      this.id,
      this.workspaceId,
      this.station.lineId,
      this.station.stationId,
    );
  }

  private endedAs(state: ReplayEndState): ReplayEnded {
    return new ReplayEnded(
      this.id,
      this.workspaceId,
      this.state.searchId,
      state,
    );
  }

  private get whatChanged() {
    return {
      resource: 'replay' as const,
      id: this.id.value,
      key: this.id.value,
    };
  }

  private changing(
    run: RunId,
    change: (entry: ReplayEntry) => ReplayEntry,
    at: Date,
  ): Replay {
    if (!this.ran(run)) {
      return this;
    }

    const results = this.state.entries.map((each) => ({
      each,
      result: each.ranAs(run) ? this.entryChange(each, change(each)) : null,
    }));
    const entries = results.map(({ each, result }) => result?.entry ?? each);
    const concluded = results.some(({ result }) => result?.newly === true);
    const wanted = results.flatMap(({ result }) =>
      result?.wanted ? [result.entry] : [],
    );

    if (entries.every((each, place) => each === this.state.entries[place])) {
      return this;
    }

    const changed = this.with({ entries });

    if (concluded) {
      changed.record(
        new ReplayEntryConcluded(
          this.id,
          this.workspaceId,
          this.state.setId,
          run,
        ),
      );
    }

    if (
      this.state.searchId !== null &&
      !this.isDispatching &&
      (!changed.spent.equals(this.spent) ||
        changed.unpricedRuns !== this.unpricedRuns)
    ) {
      changed.record(
        new ReplaySpendChanged(this.id, this.workspaceId, this.state.searchId),
      );
    }

    for (const entry of wanted) {
      changed.record(
        new ReplayJudgingRequested(
          this.id,
          this.workspaceId,
          this.state.candidateId,
          run,
          entry.original,
        ),
      );
    }

    return changed.finishedAt(at).ceilingReachedAt(at);
  }

  private entryChange(
    was: ReplayEntry,
    changed: ReplayEntry,
  ): { entry: ReplayEntry; wanted: boolean; newly: boolean } {
    const scoring = this.scoring;
    let entry: ReplayEntry;
    let wanted = false;

    // A paused calibration keeps a run that ends meanwhile as a running one would: judged, or waiting to run again.
    const takesRuns = this.isDispatching || this.isPaused;

    if (takesRuns && changed.wantsAnotherRun) {
      return { entry: changed.anotherRun(), wanted: false, newly: false };
    }
    if (!changed.wantsJudging) {
      entry = changed.scored(scoring);
    } else if (!takesRuns) {
      entry = changed.judgingFailed(STOPPED_BEFORE_JUDGING).scored(scoring);
    } else {
      wanted = true;
      const requested = changed.judgingRequested();

      entry = (
        this.state.claimMarks === null
          ? requested
          : requested.claimJudgingRequested(this.state.claimMarks)
      ).scored(scoring);
    }

    return {
      entry,
      wanted,
      newly:
        !(was.hasEnded && was.concludedFor(scoring)) &&
        entry.hasEnded &&
        entry.concludedFor(scoring),
    };
  }

  ceilingReachedAt(at: Date): Replay {
    return this.stoppedAtCeiling(
      this.charged.meets(this.runCeiling) ||
        (this.occupying.length === 0 &&
          this.state.entries.some((each) => each.isWaiting) &&
          !this.fitsAnotherRun(0)),
      at,
    );
  }

  /**
   * What its runs and the judging of them spent so far, with whatever else
   * shares the ceiling: a calibration's own, or its search's (R10-21). Once
   * that meets the ceiling, it stops as it does when its runs reach theirs.
   */
  spentSoFarAt(spentSoFar: Money, ceiling: Money, at: Date): Replay {
    return this.stoppedAtCeiling(spentSoFar.meets(ceiling), at);
  }

  private stoppedAtCeiling(reached: boolean, at: Date): Replay {
    if (
      !REPLAY_LIFECYCLE.can('reachCeiling', this.state.stage.kind) ||
      !reached
    ) {
      return this;
    }

    const toCancel = this.runsInFlight;

    // One whose runs all ended pauses too while a judging is left: its ceiling holds that judging, which only a resume releases.
    if (
      this.pausesAtCeiling &&
      REPLAY_LIFECYCLE.can('pause', this.state.stage.kind)
    ) {
      return this.state.entries.every(
        (each) => each.hasEnded && each.concludedFor(this.scoring),
      )
        ? this
        : this.pausedAtCeiling(at, toCancel);
    }
    if (this.state.entries.every((each) => each.hasEnded)) {
      return this;
    }

    const over = this.with({
      stage: {
        kind: REPLAY_LIFECYCLE.next('reachCeiling', this.state.stage.kind),
        endedAt: at,
        stop: null,
      },
      entries: this.state.entries.map((each) =>
        each.skipped().scored(this.scoring),
      ),
    });

    over.record(new ReplayCeilingReached(this.id, this.workspaceId, toCancel));
    over.record(this.endedAs('ceiling-reached'));

    return over;
  }

  // Waiting entries stay waiting and a run a runner already took finishes; only runs no runner took yet are cancelled.
  private pausedAtCeiling(at: Date, toCancel: readonly RunId[]): Replay {
    const paused = this.with({
      stage: {
        kind: REPLAY_LIFECYCLE.next('pause', this.state.stage.kind),
        pausedAt: at,
      },
    });

    paused.record(
      new ReplayCeilingReached(this.id, this.workspaceId, toCancel),
    );

    return paused;
  }

  private finishedAt(at: Date): Replay {
    if (
      !REPLAY_LIFECYCLE.can('finish', this.state.stage.kind) ||
      !this.state.entries.every(
        (each) => each.hasEnded && each.concludedFor(this.scoring),
      ) ||
      // A paused calibration with runs to take up again finishes only once it has.
      (this.isPaused &&
        this.state.entries.some(
          (each) => each.runsOnResume || each.judgedOnResume,
        ))
    ) {
      return this;
    }

    const finished = this.with({
      stage: {
        kind: REPLAY_LIFECYCLE.next('finish', this.state.stage.kind),
        endedAt: at,
        stop: null,
      },
    });

    finished.record(this.endedAs('finished'));

    return this.state.calibration ? finished.recalibrated() : finished;
  }

  private recalibrated(): Replay {
    return this.secondRoundRequested(true);
  }

  // Each run judged once is judged again, so the judge's agreement with itself is read on this replay too (DOP-76).
  rejudgingRequested(): Replay {
    if (this.isInProgress) {
      throw new InvalidReplayError('is judged twice only once it ended');
    }

    return this.state.entries.some((each) => each.wantsRejudging)
      ? this.secondRoundRequested(false)
      : this;
  }

  /**
   * Whether the replay's verdicts answered the questions the judge asks of its set now: each verdict the one asked now
   * of its run, so a reading taken before a run's reference changed question is read again. Before Spotlight kept which
   * question a verdict answered, the handover question also asked that a replay's note come to the accepted run's, so
   * those verdicts read only a set judged on the change question.
   */
  answered(set: AskedQuestions): boolean {
    return this.state.entries.every(({ verdict, original }) => {
      if (verdict === null) {
        return true;
      }
      if (verdict.question === null) {
        return set.referenceQuestion === 'change';
      }

      const asked = set.referenceOf(original)?.question ?? null;

      return asked === null || asked === verdict.question;
    });
  }

  // Runs judged twice cost a judge session each.
  get toRejudge(): number {
    return this.state.entries.filter((each) => each.wantsRejudging).length;
  }

  private secondRoundRequested(recheck: boolean): Replay {
    const entries = this.state.entries.map((entry) => {
      const rechecked = recheck ? entry.recheckRequested() : entry;

      return entry.wantsRejudging ? rechecked.rejudgingRequested() : rechecked;
    });
    const requested = this.with({ entries });

    for (const [place, entry] of this.state.entries.entries()) {
      const now = itemAt(entries, place);
      const run = entry.run;

      if (!run || !now) {
        continue;
      }
      if (!entry.secondJudging && now.secondJudging) {
        requested.record(
          new ReplayRejudgingRequested(this.id, this.workspaceId, run),
        );
      }
      if (!entry.recheck && now.recheck) {
        requested.record(
          new ReplayRecheckRequested(this.id, this.workspaceId, run),
        );
      }
    }

    return requested;
  }

  private with(part: Partial<State>): Replay {
    const next = new Replay({ ...this.state, ...part }, this.isDeleted);

    next.inheritEvents(this);
    if (this.isInProgress && !next.isInProgress) {
      next.record(this.letGoOfSet());
    }

    return next;
  }
}
