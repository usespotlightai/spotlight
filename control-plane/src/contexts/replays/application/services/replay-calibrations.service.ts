import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { LiveConfigRunsPort } from '@replays/application/ports/live-config-runs.port';
import type { StationThemesPort } from '@replays/application/ports/station-themes.port';
import type { JudgingPrices } from '@replays/application/services/judging-prices.service';
import type { LiveCandidates } from '@replays/application/services/live-candidates.service';
import type { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import type { SearchMonths } from '@replays/application/services/search-months.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { ownWorkReadOf } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  type CalibrationMeasure,
  StationCalibration,
} from '@replays/domain/aggregates/station-calibration.aggregate';
import type { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import type { ReplayJudgeSpendRepository } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationCalibrationRepository } from '@replays/domain/repositories/station-calibration.repository';
import {
  type CalibrationLack,
  calibrationLackOf,
} from '@replays/domain/services/calibration-lack';
import {
  type CalibrationPlan,
  calibrationPlanOf,
} from '@replays/domain/services/calibration-plan';
import {
  type CalibrationPause,
  type CalibrationResume,
  calibrationPauseOf,
  type ResumeTerms,
  calibrationResumeOf,
  pauseRaiseOf,
} from '@replays/domain/services/calibration-resume';
import {
  type CalibrationCaveat,
  type CalibrationGate,
  type CalibrationStatus,
  calibrationFrom,
  calibrationGateOf,
  calibrationStatusOf,
  claimOnPatternOf,
  measuredDiscordanceOf,
  noiseDiscordanceOf,
  noiseOnPatternOf,
  onlyNoiseMisses,
  patternClaimGateOf,
  patternNoiseGateOf,
  searchCaveatOf,
  stopsSearch,
} from '@replays/domain/services/calibration-status';
import {
  type CalibrationRetry,
  calibrationRetryOf,
  calibrationStopOf,
} from '@replays/domain/services/calibration-stop';
import {
  controlSizingAt,
  type SideRepeats,
} from '@replays/domain/services/catastrophe-bound';
import {
  type ConfigPrice,
  calibrationNeedOf,
  perRunOf,
  configPriceOf,
  liveRunPricesOf,
  type PricedFrom,
  replaysOfConfig,
  calibrationStartNeed,
  seedCalibrationTasks,
} from '@replays/domain/services/comparable-sample';
import {
  grownBy,
  growthHeld,
  holdsGrowth,
  standsAsReading,
  growthRunsOf,
  MOST_GROWTHS,
  MOST_POOLED,
  measuredBy,
  measuresCalibration,
  type PatternClaim,
  type PatternClaimReading,
  type PatternNoise,
  patternClaimOf,
  patternNoiseOf,
  pooledReadingOf,
  readOriginalsOf,
  setLackOf,
  replayPairsOf,
  type SentBackLack,
  type SideTasks,
  calibrationOrderOf,
  sentBackLackOf,
} from '@replays/domain/services/replay-calibration';
import { nextMonthStartOf } from '@replays/domain/services/search-schedule';
import { calibratingSeedOrderOf } from '@replays/domain/services/seed-order';
import {
  type CalibrationCeiling,
  type CalibrationMonthShare,
  calibrationCeilingOf,
  calibrationMonthShareOf,
  calibrationOverMonthOf,
  calibrationShareCeilingOf,
  type SearchMonthLeft,
} from '@replays/domain/services/sized-ceilings';
import { endedCalibrationsShownSince } from '@replays/domain/services/spent-so-far';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ControlSizing } from '@replays/domain/value-objects/candidate-proof';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money, wholeCeilingOf } from '@replays/domain/value-objects/money.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import {
  heldBecause,
  judgeIfSet,
  judgeOf,
  judgeToStart,
} from '@replays/domain/value-objects/team-judge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const TRACKING_REPEATS = 2;

// The newest replays elsewhere on the team a judge's price is read from, as many as a station's own.
const JUDGED_ELSEWHERE = 3;

interface LiveKey {
  readonly fingerprint: StationFingerprint;
  readonly agentFingerprint: StationFingerprint;
  readonly rubricVersion: RubricVersion | null;
}

// A config that replays measured, live or not; only the live one's agent is known.
type MeasuredKey = Omit<LiveKey, 'agentFingerprint'> & {
  readonly agentFingerprint: StationFingerprint | null;
};

export type CalibrationStart =
  | {
      readonly outcome: 'started' | 'measuring' | 'resumed';
      readonly replayId: ReplayId;
    }
  // A paused calibration of the station waits for its budget; a start takes it up rather than starting afresh.
  | { readonly outcome: 'paused'; readonly pause: CalibrationPause }
  | {
      readonly outcome: 'no-replay-check' | 'no-runs-to-replay' | 'searching';
    }
  | {
      readonly outcome: 'too-few-tasks';
      readonly tasks: number;
      readonly uncorrected: number;
      readonly sentBack: number;
      readonly minTasks: number;
      readonly minSideTasks: number;
    }
  | {
      // Judged on the handover question, it reads only once enough first runs people sent back are replayed.
      readonly outcome: 'too-few-sent-back';
      readonly sentBack: number;
      readonly minSideTasks: number;
    }
  | {
      readonly outcome: 'awaiting-live-runs';
      readonly runs: number;
      readonly needed: number;
    }
  | {
      readonly outcome: 'ceiling-too-low';
      readonly perRun: Money;
      readonly pricedFrom: PricedFrom;
      readonly needed: Money;
      // The part of needed that judging its runs takes; null until the station's judge is priced.
      readonly judging: Money | null;
      readonly ceiling: Money;
      // The tasks it replays twice.
      readonly tasks: number;
      // The raise a config pull request would propose, for a written ceiling Spotlight may raise.
      readonly raise: CeilingRaise | null;
    }
  | {
      // Judging a calibration under a sized ceiling needs more than what is left of the line's search month (R11-P1-83).
      readonly outcome: 'over-month';
      readonly needed: Money;
      readonly left: Money;
      // Whether only what second judgings hold keeps it out, so the room returns with their verdicts.
      readonly awaitsVerdicts: boolean;
    };

// A start the set or the price of its runs refuses, which a plan says before anyone starts it.
type UnreadableStart = Extract<
  CalibrationStart,
  {
    readonly outcome:
      | 'too-few-tasks'
      | 'too-few-sent-back'
      | 'ceiling-too-low'
      | 'over-month'
      | 'awaiting-live-runs';
  }
>;

// What a start now answers instead of starting one: the set has no runs, a search or a calibration already measures the station, or the set or price refuses it.
export type PlanRefusal =
  | UnreadableStart
  | { readonly outcome: 'no-runs-to-replay' | 'searching' }
  | { readonly outcome: 'measuring'; readonly replayId: ReplayId }
  | { readonly outcome: 'paused'; readonly pause: CalibrationPause };

// A plan of a team whose judge cannot judge is refused first: its calibration would judge nothing.
type CalibrationPlanRefusal =
  | PlanRefusal
  | { readonly outcome: 'judging-held'; readonly reason: string };

export interface CalibrationPlanning {
  readonly plan: CalibrationPlan;
  readonly refusal: CalibrationPlanRefusal | null;
  // For a written replay_check ceiling too low to calibrate, or a calibration paused on the line's month, the raise that would pay for it.
  readonly raise: CeilingRaise | null;
  // The paused calibration a start takes up, with the runs it has left and what they need; null when a start starts afresh.
  readonly resumes: PausedRest | null;
}

interface PausedRest {
  readonly replayId: ReplayId;
  readonly runs: number;
  // Null until the rest can be priced.
  readonly needed: Money | null;
}

// A paused calibration of the station and why it still waits, for the station to say.
export interface StationPause {
  readonly replayId: ReplayId;
  readonly pause: CalibrationPause;
  // A search measures the station now, and goes first.
  readonly searching: boolean;
}

interface HeldCalibration {
  readonly replay: Replay;
  readonly resume: CalibrationResume;
  readonly isStuck: boolean;
}

const restNeededOf = (resume: CalibrationResume): Money | null => {
  if (resume.kind === 'resumes') {
    return resume.needed;
  }
  if (resume.kind !== 'paused') {
    return null;
  }

  switch (resume.pause.kind) {
    case 'month':
      return resume.pause.needed;
    case 'ceiling':
    case 'unpriced':
    case 'search':
      return null;
  }
};

// The ceiling a calibration starts under, and the replay_check that writes it, or sizes it when unwritten.
interface Under {
  readonly ceiling: Money;
  readonly threshold: ReplayThreshold | null;
  // The line's search policy, whose month a sized ceiling must fit.
  readonly search: SearchPolicy | null;
}

const newestFirst = (one: Replay, other: Replay): number =>
  (other.endedAt ?? other.startedAt).getTime() -
  (one.endedAt ?? one.startedAt).getTime();

const uniqueById = (replays: readonly Replay[]): Replay[] => [
  ...new Map(replays.map((each) => [each.id.value, each])).values(),
];

// The readings a pooled measure reads, the newest replay first among them.
interface PooledReadings extends Pick<
  PatternClaimReading,
  'readings' | 'originals' | 'ownWork'
> {
  readonly newest: Replay;
}

// A replay and the replays, oldest first, whose reading it grows.
interface Chain {
  readonly grown: readonly Replay[];
  readonly replay: Replay;
}

const replaysOf = ({ grown, replay }: Chain): readonly Replay[] => [
  ...grown,
  replay,
];

const uniqueRuns = (runs: readonly RunId[]): RunId[] => [
  ...new Map(runs.map((each) => [each.value, each])).values(),
];

export class ReplayCalibrations {
  constructor(
    private readonly calibrations: StationCalibrationRepository,
    private readonly replays: ReplayRepository,
    private readonly candidates: CandidateRepository,
    private readonly searches: SearchRepository,
    private readonly sets: ReplaySetRepository,
    private readonly configs: StationConfigs,
    private readonly live: LiveCandidates,
    private readonly liveRuns: LiveConfigRunsPort,
    private readonly uncorrected: UncorrectedRuns,
    private readonly refreshing: Pick<RefreshReplaySets, 'refreshBefore'>,
    private readonly judging: Pick<JudgingPrices, 'perSessionOf'>,
    readonly standard: CalibrationStandard,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly ownWork: Pick<OwnWorkJudgmentRepository, 'ofReplays'>,
    private readonly themes: StationThemesPort,
    private readonly judges: JudgesPort,
    private readonly months: Pick<SearchMonths, 'of'>,
    private readonly spends: Pick<ReplayJudgeSpendRepository, 'ofReplays'>,
  ) {}

  async replayEnded(event: ReplayEnded): Promise<void> {
    if (event.state === 'deleted') {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const replay = await this.replays.find(event.replayId);

      if (replay) {
        await this.recorded(replay);
      }
    });
  }

  // A verdict on own work that came in after its replay ended reads the reading again.
  async ownWorkJudged(replayId: ReplayId): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const replay = await this.replays.find(replayId);

      // Only an ended replay reads; one still running reads it all when it ends.
      if (replay?.endedAt) {
        await this.recorded(replay);
      }
    });
  }

  // The team retracted a send-back of a run at the station, or undid that: each reading of the station is read again from the replays and verdicts it already has, with the run on the side it is on now. Nothing is replayed or judged again.
  async sidesChanged(stationId: StationId): Promise<void> {
    for (const calibration of await this.calibrations.ofStation(stationId)) {
      await this.transaction.inTransaction(async () => {
        const replay = await this.replays.find(calibration.replayId);

        if (replay?.endedAt) {
          await this.recorded(replay);
        }
      });
    }
  }

  private async recorded(replay: Replay): Promise<void> {
    const reading = await this.readingAfter(replay);

    if (!reading || reading.next === reading.kept) {
      return;
    }
    if (reading.kept) {
      await this.calibrations.save(reading.next);
    } else {
      await this.calibrations.add(reading.next);
    }
  }

  // The reading a replay leaves for its config, beside the one kept now.
  private async readingAfter(replay: Replay): Promise<{
    readonly kept: StationCalibration | null;
    readonly next: StationCalibration;
    readonly set: ReplaySet;
  } | null> {
    const candidate = await this.candidates.find(replay.candidateId);
    const growth = candidate?.isLive === true && grownBy(replay);

    if (!candidate || (!growth && !measuredBy(replay, candidate))) {
      return null;
    }

    const kept = await this.calibrations.forConfig(
      replay.station.stationId,
      candidate.fingerprint,
      replay.rubricVersion,
    );

    if (growth && !kept) {
      return null;
    }

    const set = await this.sets.find(replay.setId);

    if (!set) {
      return null;
    }

    const measure = await this.pooledMeasureOf(
      set,
      {
        fingerprint: candidate.fingerprint,
        rubricVersion: replay.rubricVersion,
      },
      replay,
    );

    if (!measure) {
      return null;
    }

    const live = kept
      ? null
      : await this.configs.live(
          replay.station.lineId,
          replay.station.stationId,
        );

    return {
      kept,
      set,
      next: kept
        ? kept.remeasured(measure, this.standard, set)
        : StationCalibration.measured({
            station: replay.station,
            setId: replay.setId,
            fingerprint: candidate.fingerprint,
            // Only the live config's agent is known; a replay of another config leaves it unread.
            agentFingerprint: live?.fingerprint.equals(candidate.fingerprint)
              ? live.agentFingerprint
              : null,
            rubricVersion: replay.rubricVersion,
            ...measure,
          }),
    };
  }

  // What the reading the search's seed, just ended, leaves lacks, when it
  // stops the search; null when it does not. The replay.ended reaction keeps
  // that reading.
  async seedUncalibrated(
    search: Pick<Search, 'seed' | 'aim'>,
    replays: readonly Replay[],
  ): Promise<CalibrationLack | null> {
    const seed = replays.find((each) => search.seed.replay.is(each.id));
    const reading = seed ? await this.readingAfter(seed) : null;

    if (reading === null) {
      return null;
    }

    const question = reading.set.referenceQuestion;

    if (!stopsSearch(reading.next, this.standard, question)) {
      return null;
    }

    const status = calibrationStatusOf({
      current: reading.next,
      newest: reading.next,
      measuring: null,
      standard: this.standard,
      question,
    });

    const stops =
      !onlyNoiseMisses(status) ||
      (await this.patternNoiseIn(reading.next, search.aim)) === null;

    return stops
      ? calibrationLackOf(status, this.standard, question, {
          tasks: reading.set.entries.length,
          sides: await this.sideTasksOf(reading.set),
        })
      : null;
  }

  async statusOf(set: ReplaySet): Promise<CalibrationStatus | null> {
    const key = await this.liveKeyOf(set);

    return key && this.keyStatusOf(set, key);
  }

  // The calibration of the station under the config and the judge that a replay ran under, which may be live no longer.
  async configStatusOf(replay: Replay): Promise<CalibrationStatus | null> {
    const set = await this.sets.find(replay.setId);
    const candidate = await this.candidates.find(replay.candidateId);

    return (
      set &&
      candidate &&
      this.keyStatusOf(set, {
        fingerprint: candidate.fingerprint,
        agentFingerprint: null,
        rubricVersion: replay.rubricVersion,
      })
    );
  }

  private async keyStatusOf(
    set: ReplaySet,
    key: MeasuredKey,
  ): Promise<CalibrationStatus> {
    const { stationId } = set.station;
    const stored = await this.readingOn(
      set,
      await this.calibrations.forConfig(
        stationId,
        key.fingerprint,
        key.rubricVersion,
      ),
    );
    const replays = stored
      ? uniqueById([
          ...(await this.replays.inProgressOfTeam(set.teamId)).filter((each) =>
            each.setId.equals(set.id),
          ),
          ...(
            await this.replays.liveEndedOfSetAfter(set.id, stored.measuredAt)
          ).filter((each) => !each.id.equals(stored.replayId)),
        ])
      : await this.replays.ofSet(set.id);
    const live = await this.liveReplaysOf(replays, key);
    // A reading keeps the corrections known when it is measured; one ended since reads them all again.
    const measure = live.some(
      (each) => measuredBy(each, { isLive: true }) || grownBy(each),
    )
      ? await this.pooledMeasureOf(set, key)
      : null;
    const current = calibrationFrom(
      { station: set.station, setId: set.id, ...key },
      measure ? [measure] : [],
      this.standard,
      set,
      stored,
    );

    return calibrationStatusOf({
      current,
      newest: current ?? (await this.newestStandingAt(stationId)),
      measuring: live.find((each) => each.isDispatching)?.id ?? null,
      standard: this.standard,
      question: set.referenceQuestion,
    });
  }

  // The kept reading, unless its replay answered another question than the one the set's replays are asked now: it is then read again (R10).
  private async readingOn(
    set: ReplaySet,
    kept: StationCalibration | null,
  ): Promise<StationCalibration | null> {
    const standing = await this.standing(kept);

    if (!standing) {
      return null;
    }

    const replay = await this.replays.find(standing.replayId);

    return replay?.answered(set) === false ? null : standing;
  }

  private async standing(
    kept: StationCalibration | null,
  ): Promise<StationCalibration | null> {
    const replay = kept ? await this.replays.find(kept.replayId) : null;

    return replay && !standsAsReading(replay) ? null : kept;
  }

  // A reading that does not stand hides none kept before it.
  private async newestStandingAt(
    stationId: StationId,
  ): Promise<StationCalibration | null> {
    for (const each of await this.calibrations.ofStation(stationId)) {
      if (await this.standing(each)) {
        return each;
      }
    }

    return null;
  }

  // Every reading of a config on the set as it is, pooled, as of its newest
  // replay; a growth is read with the reading it grows, never on its own, and
  // a reading of runs the set no longer holds is left out (DOP-77).
  private async pooledMeasureOf(
    set: ReplaySet,
    key: Pick<LiveKey, 'fingerprint' | 'rubricVersion'>,
    ended: Replay | null = null,
  ): Promise<CalibrationMeasure | null> {
    const pooled = await this.pooledReadingsOf(set, key, ended);

    if (!pooled) {
      return null;
    }

    const { figures, passRule } = pooledReadingOf(
      pooled.readings,
      pooled.originals,
      pooled.ownWork,
    );

    return {
      replayId: pooled.newest.id,
      figures,
      passRule,
      at: pooled.newest.endedAt ?? this.clock.now(),
    };
  }

  // The readings a pooled measure reads, with the sides of their first runs and the own work of those sent back.
  private async pooledReadingsOf(
    set: ReplaySet,
    key: Pick<LiveKey, 'fingerprint' | 'rubricVersion'>,
    ended: Replay | null = null,
  ): Promise<PooledReadings | null> {
    const replays = uniqueById([
      ...(ended ? [ended] : []),
      ...(await this.replays.liveEndedOfSetAfter(set.id, new Date(0))),
    ]).sort(newestFirst);
    const read = (await this.liveReplaysOf(replays, key)).filter(
      (each) => measuredBy(each, { isLive: true }) || grownBy(each),
    );
    // A growth sits in its chain with what it grows, so a few more replays than readings are read.
    const chains: Chain[] = [];

    for (const each of read.slice(0, MOST_POOLED * (MOST_GROWTHS + 1))) {
      const chain = await this.chainOf(each);

      if (chain) {
        chains.push(chain);
      }
    }
    const outermost = chains.filter(
      (chain) =>
        !chains.some((other) =>
          other.grown.some((each) => each.id.equals(chain.replay.id)),
        ) && replaysOf(chain).every((each) => each.answered(set)),
    );
    const newest = firstOf(outermost);
    const readings = outermost
      .filter(
        (chain) =>
          chain === newest ||
          replaysOf(chain).every((replay) =>
            replay.originals.every((run) => set.includes(run)),
          ),
      )
      .slice(0, MOST_POOLED);

    if (!newest) {
      return null;
    }

    const pooled = readings.flatMap(replaysOf);

    return {
      newest: newest.replay,
      readings: readings.map((chain) =>
        replaysOf(chain).map((replay) => ({
          entries: replay.outcome().entries,
          verdicts: new Map(
            replay.entries.map((each) => [each.position, each.verdict]),
          ),
        })),
      ),
      originals: await this.uncorrected.among(
        uniqueRuns(pooled.flatMap((each) => each.outcome().originals)),
      ),
      ownWork: ownWorkReadOf(
        await this.ownWork.ofReplays(pooled.map((each) => each.id)),
        [],
      ).runs,
    };
  }

  // A reading off live that misses its bars only on accepted runs older than the team's standard on the pattern's own claim (R11-P1-69).
  private async patternClaimIn(
    set: ReplaySet,
    status: CalibrationStatus,
    aim: PatternAim | null,
  ): Promise<PatternClaim | null> {
    const claim = aim?.claim ?? null;

    if (claim === null || status.kind !== 'off-live') {
      return null;
    }

    const pooled = await this.pooledReadingsOf(set, status.calibration);

    return pooled
      ? patternClaimOf(
          {
            ...pooled,
            claim,
            themes: await this.themes.at(
              set.station.lineId,
              set.station.stationId,
            ),
            endedAt: new Map(
              set.entries.map((each) => [each.runId.value, each.endedAt]),
            ),
          },
          this.standard,
          set.referenceQuestion,
        )
      : null;
  }

  // The set grew past the one whose replay read too few tasks, so a search's seed measures it again.
  private async remeasures(
    set: ReplaySet,
    status: CalibrationStatus | null,
  ): Promise<boolean> {
    if (status?.kind !== 'too-few') {
      return false;
    }

    const read = await this.replays.find(status.calibration.replayId);

    return read !== null && set.entries.length > read.originals.length;
  }

  async gateOf(
    set: ReplaySet,
    status: CalibrationStatus,
    aim: PatternAim | null = null,
    // The search that holds the station gives way to the one that asks, so the gate is the one that search then meets.
    givingWay = false,
  ): Promise<CalibrationGate> {
    if (givingWay && (await this.growthResumes(set))) {
      return { kind: 'calibrating' };
    }

    const gate = calibrationGateOf(
      status,
      this.standard,
      set.entries.length,
      await this.remeasures(set, status),
      await this.sideTasksOf(set),
      await this.awaitsReading(set, status, givingWay),
      set.referenceQuestion,
    );

    if (gate.kind !== 'refused') {
      return gate;
    }

    return onlyNoiseMisses(status) && 'calibration' in status
      ? patternNoiseGateOf(
          gate,
          await this.patternNoiseIn(status.calibration, aim),
          this.standard,
        )
      : patternClaimGateOf(gate, await this.patternClaimIn(set, status, aim));
  }

  // How a reading's A/A pairs split between a pattern's own tasks and the others, when the noise is the pattern's.
  private async patternNoiseIn(
    calibration: StationCalibration,
    aim: PatternAim | null,
  ): Promise<PatternNoise | null> {
    const read = aim ? await this.replays.find(calibration.replayId) : null;
    const chain = read ? await this.chainOf(read) : null;

    if (!aim || !chain) {
      return null;
    }

    const outcomes = replaysOf(chain).map((each) => each.outcome());
    const { firstRuns } = await this.uncorrected.among(
      uniqueRuns(outcomes.flatMap((each) => each.originals)),
    );

    return patternNoiseOf(
      replayPairsOf(
        outcomes
          .flatMap((each) => each.entries)
          .filter((each) => firstRuns.has(each.original.value)),
      ),
      (taskId) => aim.isPatternTask(TaskId.of(taskId)),
      this.standard,
    );
  }

  // The set's first runs a borderline reading has not read yet and would read
  // on the side near its bar, while it has grown fewer than MOST_GROWTHS times.
  private async growthOf(
    set: ReplaySet,
    status: CalibrationStatus,
    givingWay = false,
  ): Promise<readonly RunId[]> {
    if (
      status.kind !== 'borderline' ||
      status.measuring ||
      !(await this.ceilingOf(set)) ||
      (!givingWay &&
        (await this.searches.activeAtStation(set.station.stationId)))
    ) {
      return [];
    }

    const read = await this.replays.find(status.calibration.replayId);
    const chain = read ? await this.chainOf(read) : null;

    if (
      !chain ||
      chain.grown.length >= MOST_GROWTHS ||
      growthHeld(replaysOf(chain), await this.replays.ofSet(set.id))
    ) {
      return [];
    }

    return growthRunsOf(
      set.runs,
      readOriginalsOf(replaysOf(chain).map((each) => each.outcome())),
      await this.uncorrected.among(set.runs),
      status.borderlines,
    );
  }

  // Whether a borderline reading is read on more tasks before a search: a growth would start, or a paused calibration of the set goes on. A search does not wait behind one stuck at its ceiling.
  private async awaitsReading(
    set: ReplaySet,
    status: CalibrationStatus,
    givingWay: boolean,
  ): Promise<boolean> {
    if (
      status.kind !== 'borderline' ||
      (!givingWay &&
        (await this.searches.activeAtStation(set.station.stationId)))
    ) {
      return false;
    }

    const paused = await this.pausedCalibrationsOf(set);

    return paused.length > 0
      ? paused.some((each) => !each.isStuck)
      : (await this.growthOf(set, status, givingWay)).length > 0;
  }

  // Whether a paused growth of the set resumes once the station is free, whatever the reading beside it: no search starts while it replays.
  private async growthResumes(set: ReplaySet): Promise<boolean> {
    return (await this.pausedCalibrationsOf(set)).some(
      ({ replay, resume }) =>
        replay.grows !== null &&
        resume.kind === 'resumes' &&
        replay.isResumable,
    );
  }

  // The paused calibrations of the set that hold a growth back, as they stand once no search holds the station.
  private async pausedCalibrationsOf(
    set: ReplaySet,
  ): Promise<readonly HeldCalibration[]> {
    const paused: HeldCalibration[] = [];

    for (const replay of await this.replays.pausedAtStation(
      set.station.stationId,
    )) {
      const terms = await this.resumeTermsOf(replay, set);
      const resume = calibrationResumeOf({ ...terms, searching: false });

      if (holdsGrowth(set.id, { setId: replay.setId, resume })) {
        const { runsSpent, judgingSpent } = terms.paused;

        paused.push({
          replay,
          resume,
          isStuck: replay.isStuck(resume, runsSpent.plus(judgingSpent)),
        });
      }
    }

    return paused;
  }

  // The first of them that resumes now; null when none does.
  private async resumePaused(
    paused: readonly HeldCalibration[],
    set: ReplaySet,
  ): Promise<ReplayId | null> {
    const first = paused.find(
      (each) => each.resume.kind === 'resumes' && each.replay.isResumable,
    );

    if (!first) {
      return null;
    }

    await this.replays.save(
      first.replay.takenUp(
        first.resume,
        this.clock.now(),
        ChangeActor.spotlight(set.workspaceId),
      ),
    );

    return first.replay.id;
  }

  // A borderline reading first replays the set's tasks it has not read, so
  // its figures near their bar are read on more of them, on the set as a
  // refresh leaves it. Null when nothing was started: the reading does not
  // grow, a search or replay is on, or a calibration is stuck at its ceiling.
  // One paused whose budget now allows the rest is taken up instead.
  async grow(set: ReplaySet): Promise<ReplayId | null> {
    if (!(await this.ceilingOf(set))) {
      return null;
    }

    await this.refreshing.refreshBefore(set.id);

    return this.transaction.inTransaction(async () => {
      const locked = (await this.sets.locked(set.id)) ?? set;

      if (await this.searches.activeAtStation(set.station.stationId)) {
        return null;
      }

      const status = await this.statusOf(locked);

      if (status?.kind !== 'borderline') {
        return null;
      }

      const paused = await this.pausedCalibrationsOf(locked);

      if (paused.length > 0) {
        return this.resumePaused(paused, locked);
      }

      const runs = await this.growthOf(locked, status);

      if (runs.length === 0) {
        return null;
      }

      // Held judging leaves the reading as it is: it grows once the team's judge is set again.
      const judge = judgeIfSet(await this.judges.of(locked.station.teamId));

      if (!judge) {
        return null;
      }

      // Each first run is one task the growth replays twice, as a calibration does.
      const sized = await this.ceilingOf(locked, undefined, runs.length);
      const config = await this.configs.live(
        locked.station.lineId,
        locked.station.stationId,
      );

      // A growth the line's month cannot pay for would stop short too, so it waits (R11-P1-83).
      if (
        !sized ||
        !config?.threshold ||
        calibrationOverMonthOf(
          config.threshold,
          sized.judgingPart,
          config.threshold.ceilingSized
            ? await this.searchMonthLeftOf(locked, config.search)
            : null,
        )
      ) {
        return null;
      }

      const candidate = await this.live.taken(locked);
      const replayId = ReplayId.of(this.ids.generate());

      await this.replays.add(
        Replay.start({
          judge,
          id: replayId,
          set: locked.snapshot,
          candidate: candidate.asReplayed,
          baseline: false,
          ceiling: sized.ceiling,
          judgingPart: sized.judgingPart,
          repeats: TRACKING_REPEATS,
          runSubset: runs,
          grows: status.calibration.replayId,
          at: this.clock.now(),
          by: ChangeActor.spotlight(locked.workspaceId),
        }),
      );

      return replayId;
    });
  }

  // A calibration of these tasks, every task of the set unless it grows a reading, replays under the line's replay_check ceiling, sized from its whole plan when the line leaves it out (R11-P1-83).
  private async ceilingOf(
    set: ReplaySet,
    price?: ConfigPrice | null,
    tasks: number = set.entries.length,
  ): Promise<CalibrationCeiling | null> {
    const threshold = (
      await this.configs.live(set.station.lineId, set.station.stationId)
    )?.threshold;

    if (!threshold) {
      return null;
    }

    return calibrationCeilingOf(
      threshold,
      price === undefined
        ? await this.priceOf(set, threshold.ceiling.currency)
        : price,
      tasks,
    );
  }

  // A replay with the replays whose reading it grows before it, oldest
  // first; null when one of them is gone, so no reading is read on part.
  private async chainOf(replay: Replay): Promise<Chain | null> {
    const grown: Replay[] = [];

    for (
      let grows = replay.grows;
      grows && grown.length < MOST_GROWTHS;
      grows = grown[0]?.grows ?? null
    ) {
      const found = await this.replays.find(grows);

      if (!found) {
        return null;
      }

      grown.unshift(found);
    }

    return { grown, replay };
  }

  // What a search of the station, for a pattern or not, says about its calibration.
  async caveatAt(
    setId: ReplaySetId,
    aim: PatternAim | null = null,
  ): Promise<CalibrationCaveat | null> {
    const set = await this.sets.find(setId);

    if (!set) {
      return null;
    }

    const status = await this.statusOf(set);
    const noise =
      status && onlyNoiseMisses(status) && 'calibration' in status
        ? await this.patternNoiseIn(status.calibration, aim)
        : null;
    const claim =
      status && !noise ? await this.patternClaimIn(set, status, aim) : null;

    if (noise) {
      return noiseOnPatternOf(noise, this.standard);
    }

    return claim
      ? claimOnPatternOf(claim)
      : searchCaveatOf(status, this.standard, await this.liveKeyOf(set));
  }

  // The live config's own A/A discordance on the set, once its calibration pairs enough tasks.
  async measuredDiscordanceOn(set: ReplaySet): Promise<number | null> {
    return measuredDiscordanceOf(await this.statusOf(set), this.standard);
  }

  // The A/A discordance a check reads the station's noise at: measured, else the most the standard allows.
  async checkDiscordanceOn(set: ReplaySet): Promise<number> {
    return noiseDiscordanceOf(await this.statusOf(set), this.standard)
      .discordance;
  }

  // How many control tasks gate (b) needs at the station: from the live config's measured A/A discordance, else from the most the standard allows, which can only flag.
  controlSizingOf(
    status: CalibrationStatus | null,
    margin: number,
    repeats: SideRepeats,
  ): ControlSizing {
    return controlSizingAt(
      noiseDiscordanceOf(status, this.standard),
      margin,
      repeats,
    );
  }

  // A calibration decides on the set as a refresh leaves it, so each entry is asked the question the judge asks now (R10).
  async start(seen: ReplaySet, by: ChangeActor): Promise<CalibrationStart> {
    // Refused before the set refreshes or anything runs: a calibration nothing can judge spends for nothing.
    judgeToStart(await this.judges.of(seen.station.teamId));

    const config = await this.configs.live(
      seen.station.lineId,
      seen.station.stationId,
    );
    const currency = config?.threshold?.ceiling.currency;

    if (currency === undefined) {
      return { outcome: 'no-replay-check' };
    }

    await this.refreshing.refreshBefore(seen.id);

    const set = (await this.sets.find(seen.id)) ?? seen;

    // The locked set lets one request start the replay.
    return this.transaction.inTransaction(async () => {
      const locked = (await this.sets.locked(set.id)) ?? set;
      const price = await this.priceOf(locked, currency);
      const sized = await this.ceilingOf(locked, price);

      if (!sized) {
        return { outcome: 'no-replay-check' };
      }

      const before = await this.refusalBeforeStart(locked);

      if (before) {
        return before;
      }

      const taken = await this.takenUpAt(locked, by);

      if (taken) {
        return taken;
      }

      const refusal = await this.refusalOfUnreadableStart(
        locked,
        {
          ceiling: sized.ceiling,
          threshold: config?.threshold ?? null,
          search: config?.search ?? null,
        },
        price,
      );

      if (refusal) {
        return refusal;
      }

      const candidate = await this.live.taken(locked);
      const replayId = ReplayId.of(this.ids.generate());
      const month = await this.monthShareOf(
        locked,
        config?.threshold ?? null,
        config?.search ?? null,
        price,
      );
      const need =
        price?.kind === 'priced'
          ? calibrationNeedOf(price, locked.entries.length)
          : null;
      // The share of the set whose judging the month holds now; the calibration pauses there until the month renews.
      const under =
        month.kind === 'part' && need?.judging
          ? calibrationShareCeilingOf(
              {
                total: Money.none(need.runs.currency),
                judging: Money.none(need.runs.currency),
              },
              { runs: need.runs, judging: need.judging },
              month.share,
            )
          : sized;
      // The side with fewer runs first: a ceiling that stops it early then cuts the other (R10-22).
      const firstTasks = calibrationOrderOf(
        locked.entries,
        await this.uncorrected.among(locked.runs),
      );

      await this.replays.add(
        Replay.start({
          judge: judgeToStart(await this.judges.of(locked.station.teamId)),
          id: replayId,
          set: locked.snapshot,
          candidate: candidate.asReplayed,
          baseline: false,
          ceiling: under.ceiling,
          // The ceiling pays for judging its runs too (R10-21).
          judgingPart: under.judgingPart,
          plannedRate: perRunOf(price),
          repeats: TRACKING_REPEATS,
          // Judged twice and checked twice once it ends, as a search's is, so a search reuses its reading (DOP-77).
          calibration: true,
          firstTasks,
          at: this.clock.now(),
          by,
        }),
      );

      return { outcome: 'started', replayId };
    });
  }

  // A start takes up the station's paused calibration, if it has one: resumed, still paused, or ended because its config or judge changed, after which a start starts afresh.
  private async takenUpAt(
    set: ReplaySet,
    by: ChangeActor,
  ): Promise<CalibrationStart | null> {
    const paused = await this.pausedAt(set);

    if (!paused) {
      return null;
    }
    if (!paused.isResumable) {
      return { outcome: 'measuring', replayId: paused.id };
    }

    const taken = await this.takeUp(paused, set, by);

    switch (taken.kind) {
      case 'resumes':
        return { outcome: 'resumed', replayId: paused.id };
      case 'paused':
        return { outcome: 'paused', pause: taken.pause };
      case 'waits':
        return { outcome: 'measuring', replayId: paused.id };
      case 'stale':
      case 'judge-changed':
        return null;
    }
  }

  /**
   * The station's calibration paused at its ceiling, or the newest one that ended at its ceiling before pausing
   * existed, while it still may be taken up; null when there is none.
   */
  async pausedAt(set: ReplaySet): Promise<Replay | null> {
    const { stationId } = set.station;
    const paused = (await this.replays.pausedAtStation(stationId)).find(
      (each) => each.isPaused,
    );

    if (paused) {
      return paused;
    }

    const last = await this.replays.newestCalibrationEndedAtStationSince(
      stationId,
      endedCalibrationsShownSince(this.clock.now()),
    );

    return last?.current === 'ceiling-reached' && last.isResumable
      ? last
      : null;
  }

  // Whether a paused calibration resumes now, and under what ceiling, from the station's config, judge, price and month as they are.
  async resumeOf(replay: Replay, set: ReplaySet): Promise<CalibrationResume> {
    return calibrationResumeOf(await this.resumeTermsOf(replay, set));
  }

  private async resumeTermsOf(
    replay: Replay,
    set: ReplaySet,
  ): Promise<ResumeTerms> {
    const { lineId, stationId, teamId } = set.station;
    const config = await this.configs.live(lineId, stationId);
    const candidate = await this.candidates.find(replay.candidateId);
    const reading = await this.judges.of(teamId);
    const threshold = config?.threshold ?? null;
    const { currency } = replay.ceiling;
    const judgingSpent = (await this.spends.ofReplays([replay.id]))
      .map((each) => each.spent)
      .filter((each) => each.currency === currency)
      .reduce((sum, each) => sum.plus(each), Money.none(currency));

    return {
      paused: {
        runs: replay.entries.length,
        tasks: replay.originals.length,
        runsLeft: replay.runsLeft,
        judgedRuns: replay.judgedRuns,
        measuredRuns: replay.keptMeasuredRuns,
        runsSpent: replay.charged,
        judgingSpent,
        judgedBy: replay.judgedBy,
      },
      sameConfig:
        config !== null &&
        candidate !== null &&
        candidate.fingerprint.equals(config.fingerprint),
      sameRubric: replay.rubricVersion === config?.scoring.rubricVersion,
      judge: judgeOf(reading)?.identity ?? null,
      judging: judgeIfSet(reading) !== null,
      threshold,
      price: await this.priceOf(set, currency),
      month: threshold?.ceilingSized
        ? await this.searchMonthOf(set, config?.search ?? null)
        : null,
      search: config?.search ?? null,
      renews: nextMonthStartOf(this.clock.now()),
      searching: (await this.searches.activeAtStation(stationId)) !== null,
    };
  }

  /**
   * Takes a paused calibration up again when its budget allows, or ends it as it ends today when the station's config
   * or the team's judge changed since it paused, so its reading never mixes configs or judges. One that ended at its
   * ceiling before pausing existed is only resumed, never ended again.
   */
  async takeUp(
    replay: Replay,
    set: ReplaySet,
    by: ChangeActor,
  ): Promise<CalibrationResume> {
    const resume = await this.resumeOf(replay, set);
    const taken = replay.takenUp(resume, this.clock.now(), by);

    if (taken !== replay) {
      await this.replays.save(taken);
    }

    return resume;
  }

  // Why the station's paused calibration still waits: its budget does not allow the rest, or a search measures the station first; null otherwise.
  async pauseOf(set: ReplaySet): Promise<StationPause | null> {
    const paused = await this.pausedAt(set);

    if (!paused?.isResumable) {
      return null;
    }

    const terms = await this.resumeTermsOf(paused, set);
    const pause = calibrationPauseOf(terms);

    return pause && { replayId: paused.id, pause, searching: terms.searching };
  }

  // The tasks a calibrating search's seed replays, in its order, until its reading has enough decided ones; the fewest a reading needs when it never has.
  async seedCalibrationTasksOf(
    set: ReplaySet,
    split: Pick<HeldOutSplit, 'searched' | 'heldOut'>,
    aim: PatternAim | null,
  ): Promise<number> {
    const originals = await this.uncorrected.among(set.runs);

    return (
      seedCalibrationTasks(
        calibratingSeedOrderOf(
          split,
          aim,
          calibrationOrderOf(set.entries, originals),
        ),
        set.entries,
        originals,
        this.standard.minTasks,
      ) ?? this.standard.minTasks
    );
  }

  // Null while a replay measures the station, while it has enough of a reading, or when its last calibration did not stop short.
  async retryOf(
    set: ReplaySet,
    status: CalibrationStatus | null,
  ): Promise<CalibrationRetry | null> {
    if (
      (status?.kind !== 'too-few' && status?.kind !== 'missing') ||
      status.measuring
    ) {
      return null;
    }

    const paused = await this.pausedAt(set);

    // A paused calibration says what it waits for instead; one that ended at its ceiling before pausing existed is retried for the rest only.
    if (paused?.isPaused) {
      return null;
    }

    const last = await this.replays.newestCalibrationEndedAtStationSince(
      set.station.stationId,
      endedCalibrationsShownSince(this.clock.now()),
    );
    const stop = last && calibrationStopOf(last);

    if (!stop) {
      return null;
    }
    if (paused?.id.equals(last.id)) {
      const resume = await this.resumeOf(paused, set);

      if (resume.kind === 'paused') {
        return null;
      }
      if (resume.kind === 'resumes') {
        return calibrationRetryOf(stop, resume.needed, resume.needed);
      }
    }

    const price = await this.priceOf(set, last.ceiling.currency);
    const sized = await this.ceilingOf(set, price);

    return (
      sized &&
      calibrationRetryOf(
        stop,
        price?.kind === 'priced'
          ? wholeCeilingOf(calibrationStartNeed(price, set.entries.length))
          : null,
        sized.ceiling,
      )
    );
  }

  // What a calibration started now would replay and cost, and why it would be refused; null without a replay_check, which a start refuses first.
  async planOf(set: ReplaySet): Promise<CalibrationPlanning | null> {
    const config = await this.configs.live(
      set.station.lineId,
      set.station.stationId,
    );
    const threshold = config?.threshold;
    const currency = threshold?.ceiling.currency;
    const price =
      currency === undefined ? null : await this.priceOf(set, currency);
    const sized = await this.ceilingOf(set, price);

    if (!sized) {
      return null;
    }

    const { ceiling } = sized;
    const before = await this.refusalBeforeStart(set);
    const paused = before ? null : await this.pausedAt(set);
    const resume =
      paused?.isResumable === true ? await this.resumeOf(paused, set) : null;
    const resumes =
      paused && (resume?.kind === 'resumes' || resume?.kind === 'paused')
        ? {
            replayId: paused.id,
            runs: paused.runsLeft,
            needed: restNeededOf(resume),
          }
        : null;
    const startRefusal: PlanRefusal | null =
      before ??
      (paused && !paused.isResumable
        ? { outcome: 'measuring', replayId: paused.id }
        : null) ??
      (resume?.kind === 'paused'
        ? { outcome: 'paused', pause: resume.pause }
        : null) ??
      (resumes
        ? null
        : await this.refusalOfUnreadableStart(
            set,
            {
              ceiling,
              threshold: threshold ?? null,
              search: config?.search ?? null,
            },
            price,
          ));
    const held = heldBecause(await this.judges.of(set.station.teamId));
    const refusal: CalibrationPlanRefusal | null =
      held !== null ? { outcome: 'judging-held', reason: held } : startRefusal;
    const pausedRaise =
      startRefusal?.outcome === 'paused'
        ? pauseRaiseOf(startRefusal.pause)
        : null;

    return {
      plan: calibrationPlanOf({
        tasks: set.entries.length,
        repeats: TRACKING_REPEATS,
        perRun: perRunOf(price),
        judgingPerSession: price?.kind === 'priced' ? price.judging : null,
        judgingPart: sized.judgingPart,
        ceiling,
        startNeed:
          startRefusal?.outcome === 'ceiling-too-low'
            ? startRefusal.needed
            : null,
      }),
      refusal,
      raise:
        startRefusal?.outcome === 'ceiling-too-low'
          ? startRefusal.raise
          : pausedRaise,
      resumes,
    };
  }

  // Why a start would not start or resume a calibration now, before it looks at a paused one, in the order a start asks; a plan asks the same, so the two cannot disagree.
  private async refusalBeforeStart(
    set: ReplaySet,
  ): Promise<PlanRefusal | null> {
    if (set.entries.length === 0) {
      return { outcome: 'no-runs-to-replay' };
    }
    if (await this.searches.activeAtStation(set.station.stationId)) {
      return { outcome: 'searching' };
    }

    const measuring = (await this.statusOf(set))?.measuring ?? null;

    return measuring ? { outcome: 'measuring', replayId: measuring } : null;
  }

  private async refusalOfUnreadableStart(
    set: ReplaySet,
    { ceiling, threshold, search }: Under,
    price: ConfigPrice | null,
  ): Promise<UnreadableStart | null> {
    const { minTasks, minSideTasks } = this.standard;
    const tasks = set.entries.length;
    const sides = await this.sideTasksOf(set);

    const lack = setLackOf(set.referenceQuestion, tasks, sides, this.standard);

    if (lack === 'sent-back') {
      return {
        outcome: 'too-few-sent-back',
        sentBack: sides.sentBackTasks,
        minSideTasks,
      };
    }
    if (lack) {
      return {
        outcome: 'too-few-tasks',
        tasks,
        uncorrected: sides.uncorrectedTasks,
        sentBack: sides.sentBackTasks,
        minTasks,
        minSideTasks,
      };
    }

    if (price?.kind === 'awaiting-live-runs') {
      return {
        outcome: 'awaiting-live-runs',
        runs: price.runs,
        needed: price.needed,
      };
    }
    if (price?.kind !== 'priced') {
      return null;
    }

    // A ceiling refuses a calibration only when it cannot pay for what one costs on average; below its whole plan, it starts and pauses if its runs cost more (R11-P1-83).
    const need = calibrationNeedOf(price, tasks);

    if (!need.expected.isWithin(ceiling)) {
      return {
        outcome: 'ceiling-too-low',
        perRun: price.perRun,
        pricedFrom: price.from,
        needed: need.total,
        judging: need.judging,
        ceiling,
        tasks,
        raise: threshold?.raiseTo(need.total) ?? null,
      };
    }

    // What the month cannot pay for now waits for it to renew; only a month that never can refuses it.
    const month = await this.monthShareOf(set, threshold, search, price);

    return month.kind === 'over-month'
      ? {
          outcome: 'over-month',
          needed: month.needed,
          left: month.left,
          awaitsVerdicts: month.awaitsVerdicts,
        }
      : null;
  }

  // What is left of the line's search month, which judging calibrations draws from; null without a search policy.
  private async searchMonthLeftOf(
    set: ReplaySet,
    search: SearchPolicy | null,
  ): Promise<Money | null> {
    return (await this.searchMonthOf(set, search))?.left ?? null;
  }

  // The line's search month, which judging calibrations draws from, and what is left of it; null without a search policy.
  private async searchMonthOf(
    set: ReplaySet,
    search: SearchPolicy | null,
  ): Promise<SearchMonthLeft | null> {
    if (!search) {
      return null;
    }

    const { ceilings, tally, onceJudged } = await this.months.of(
      set.station.lineId,
      search,
      this.clock.now(),
    );

    return {
      ceiling: ceilings.search,
      left: tally.search.leftUnder(ceilings.search),
      committed: tally.search,
      onceJudged: onceJudged.search.leftUnder(ceilings.search),
    };
  }

  // What of a sized calibration of the whole set the line's month pays for now.
  private async monthShareOf(
    set: ReplaySet,
    threshold: ReplayThreshold | null,
    search: SearchPolicy | null,
    price: ConfigPrice | null,
  ): Promise<CalibrationMonthShare> {
    if (!threshold?.ceilingSized || price?.kind !== 'priced') {
      return { kind: 'whole' };
    }

    const need = calibrationNeedOf(price, set.entries.length);

    return calibrationMonthShareOf(
      threshold,
      need.judging && need.expectedJudging
        ? { planned: need.judging, expected: need.expectedJudging }
        : null,
      set.entries.length,
      await this.searchMonthOf(set, search),
    );
  }

  // What a run of the live config costs, from runs of that config only; null when the station has none.
  async priceOf(set: ReplaySet, currency: string): Promise<ConfigPrice | null> {
    const key = await this.liveKeyOf(set);

    if (!key) {
      return null;
    }

    const replays = await this.replays.ofSet(set.id);
    const candidates = await this.candidates.findMany(
      replays.map((each) => each.candidateId),
    );
    const replayed = liveRunPricesOf(
      replays,
      candidates,
      key.fingerprint,
      currency,
    );

    const judgedBy =
      judgeOf(await this.judges.of(set.station.teamId))?.identity ?? null;

    return configPriceOf(
      replayed,
      // Live runs of the same agent price it: a judge-only change leaves runs as they were.
      await this.liveRuns.of(set.station, key, currency),
      currency,
      await this.judging.perSessionOf(
        {
          live: replaysOfConfig(replays, candidates, key.fingerprint),
          station: replays,
          judge: key.rubricVersion,
          judgedBy,
          // A judge new to the station is priced by its own sessions elsewhere on the team before the previous judge's here.
          team: nonEmpty(judgedBy)
            ? await this.replays.newestJudgedElsewhere(
                set.station.teamId,
                judgedBy,
                set.station.stationId,
                JUDGED_ELSEWHERE,
              )
            : [],
        },
        currency,
      ),
    );
  }

  private async liveKeyOf(set: ReplaySet): Promise<LiveKey | null> {
    const config = await this.configs.live(
      set.station.lineId,
      set.station.stationId,
    );

    return config
      ? {
          fingerprint: config.fingerprint,
          agentFingerprint: config.agentFingerprint,
          rubricVersion: config.scoring.rubricVersion,
        }
      : null;
  }

  private async liveReplaysOf(
    replays: readonly Replay[],
    key: Pick<LiveKey, 'fingerprint' | 'rubricVersion'>,
  ): Promise<readonly Replay[]> {
    const candidates = await this.candidates.findMany(
      replays.map((each) => each.candidateId),
    );

    return replays.filter((each) => {
      const candidate = candidates.find((one) =>
        one.id.equals(each.candidateId),
      );

      return (
        candidate !== undefined &&
        candidate.fingerprint.equals(key.fingerprint) &&
        each.rubricVersion === key.rubricVersion &&
        (measuresCalibration(each.outcome(), candidate) || each.grows !== null)
      );
    });
  }

  // The sent-back first runs a station judged on the handover question still needs before it can calibrate.
  async sentBackLackOf(set: ReplaySet): Promise<SentBackLack | null> {
    return sentBackLackOf(
      set.referenceQuestion,
      (await this.sideTasksOf(set)).sentBackTasks,
      this.standard,
    );
  }

  // The set's tasks whose first run people accepted as it was, and those they sent back or corrected.
  private async sideTasksOf(set: ReplaySet): Promise<SideTasks> {
    const { uncorrected, sentBack } = await this.uncorrected.among(set.runs);
    const tasksIn = (runs: ReadonlySet<string>): number =>
      new Set(
        set.entries
          .filter((each) => runs.has(each.runId.value))
          .map((each) => each.taskId.value),
      ).size;

    return {
      uncorrectedTasks: tasksIn(uncorrected),
      sentBackTasks: tasksIn(sentBack),
    };
  }
}
