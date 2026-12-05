import type { LiveConfigRunsPort } from '@replays/application/ports/live-config-runs.port';
import type { LiveCandidates } from '@replays/application/services/live-candidates.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  type CalibrationMeasure,
  StationCalibration,
} from '@replays/domain/aggregates/station-calibration.aggregate';
import type { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { StationCalibrationRepository } from '@replays/domain/repositories/station-calibration.repository';
import {
  type CalibrationGate,
  type CalibrationStatus,
  calibrationFrom,
  calibrationGateOf,
  calibrationStatusOf,
  measuredDiscordanceOf,
  stopsSearch,
} from '@replays/domain/services/calibration-status';
import {
  controlSizingOf,
  type SideRepeats,
} from '@replays/domain/services/catastrophe-bound';
import {
  type ConfigPrice,
  calibrationCost,
  configPriceOf,
  liveCostPerRunOf,
  type PricedFrom,
} from '@replays/domain/services/comparable-sample';
import {
  type CalibrationOriginals,
  calibrationFiguresOf,
  calibrationPassRuleOf,
  measuredBy,
  measuresCalibration,
  readsEitherSide,
  type SideTasks,
} from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ControlSizing } from '@replays/domain/value-objects/candidate-proof';
import type { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

const TRACKING_REPEATS = 2;

interface LiveKey {
  readonly fingerprint: StationFingerprint;
  readonly agentFingerprint: StationFingerprint;
  readonly rubricVersion: RubricVersion | null;
}

export type CalibrationStart =
  | { readonly outcome: 'started' | 'measuring'; readonly replayId: ReplayId }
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
      readonly outcome: 'awaiting-live-runs';
      readonly runs: number;
      readonly needed: number;
    }
  | {
      readonly outcome: 'ceiling-too-low';
      readonly perRun: Money;
      readonly pricedFrom: PricedFrom;
      readonly needed: Money;
      readonly ceiling: Money;
      readonly minTasks: number;
    };

const newestFirst = (one: Replay, other: Replay): number =>
  (other.endedAt ?? other.startedAt).getTime() -
  (one.endedAt ?? one.startedAt).getTime();

const uniqueById = (replays: readonly Replay[]): Replay[] => [
  ...new Map(replays.map((each) => [each.id.value, each])).values(),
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
    readonly standard: CalibrationStandard,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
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
  } | null> {
    const candidate = await this.candidates.find(replay.candidateId);

    if (!candidate || !measuredBy(replay.outcome(), candidate)) {
      return null;
    }

    const measure = this.measureOf(
      replay,
      await this.uncorrected.among(replay.outcome().originals),
    );
    const kept = await this.calibrations.forConfig(
      replay.station.stationId,
      candidate.fingerprint,
      replay.rubricVersion,
    );

    return {
      kept,
      next: kept
        ? kept.remeasured(measure, this.standard)
        : StationCalibration.measured({
            station: replay.station,
            setId: replay.setId,
            fingerprint: candidate.fingerprint,
            rubricVersion: replay.rubricVersion,
            ...measure,
          }),
    };
  }

  // Whether the search's seed, just ended, leaves a reading that stops the
  // search. The replay.ended reaction keeps that reading.
  async seedUncalibrated(
    search: Search,
    replays: readonly Replay[],
  ): Promise<boolean> {
    const seed = replays.find((each) => search.seed.replay.is(each.id));
    const reading = seed ? await this.readingAfter(seed) : null;

    return reading !== null && stopsSearch(reading.next, this.standard);
  }

  async statusOf(set: ReplaySet): Promise<CalibrationStatus | null> {
    const key = await this.liveKeyOf(set);

    if (!key) {
      return null;
    }

    const { stationId } = set.station;
    const stored = await this.calibrations.forConfig(
      stationId,
      key.fingerprint,
      key.rubricVersion,
    );
    const replays = stored
      ? uniqueById([
          ...(await this.replays.inProgressOfTeam(set.teamId)).filter((each) =>
            each.setId.equals(set.id),
          ),
          ...(
            await this.replays.liveEndedOfSetAfter(set.id, stored.measuredAt)
          ).filter((each) => !each.id.equals(stored.replayId)),
        ]).sort(newestFirst)
      : [...(await this.replays.ofSet(set.id))].sort(newestFirst);
    const live = await this.liveReplaysOf(replays, key);
    const measured = live
      .filter((each) => measuredBy(each.outcome(), { isLive: true }))
      .reverse();
    const originals = await this.uncorrected.among(
      uniqueRuns(measured.flatMap((each) => each.outcome().originals)),
    );
    const current = calibrationFrom(
      { station: set.station, setId: set.id, ...key },
      measured.map((each) => this.measureOf(each, originals)),
      this.standard,
      stored,
    );

    return calibrationStatusOf({
      current,
      newest: current ?? (await this.calibrations.newestAt(stationId)),
      measuring: live.find((each) => each.isDispatching)?.id ?? null,
      standard: this.standard,
    });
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
  ): Promise<CalibrationGate> {
    return calibrationGateOf(
      status,
      this.standard,
      set.entries.length,
      await this.remeasures(set, status),
      await this.sideTasksOf(set),
    );
  }

  // The live config's own A/A discordance on the set, once its calibration pairs enough tasks.
  async measuredDiscordanceOn(set: ReplaySet): Promise<number | null> {
    return measuredDiscordanceOf(await this.statusOf(set), this.standard);
  }

  // How many control tasks gate (b) needs at the station: from the live config's measured A/A discordance, else from the most the standard allows, which can only flag.
  controlSizingOf(
    status: CalibrationStatus | null,
    margin: number,
    repeats: SideRepeats,
  ): { readonly sizing: ControlSizing; readonly measured: boolean } {
    const measured = measuredDiscordanceOf(status, this.standard);

    return {
      sizing: controlSizingOf(
        measured ?? this.standard.maxDiscordance,
        margin,
        repeats,
      ),
      measured: measured !== null,
    };
  }

  async start(set: ReplaySet, by: ChangeActor): Promise<CalibrationStart> {
    const config = await this.configs.live(
      set.station.lineId,
      set.station.stationId,
    );

    const ceiling = config?.threshold?.ceiling;

    if (!ceiling) {
      return { outcome: 'no-replay-check' };
    }
    if (set.entries.length === 0) {
      return { outcome: 'no-runs-to-replay' };
    }

    // The locked set lets one request start the replay.
    return this.transaction.inTransaction(async () => {
      const locked = (await this.sets.locked(set.id)) ?? set;

      if (await this.searches.activeAtStation(set.station.stationId)) {
        return { outcome: 'searching' };
      }

      const measuring = (await this.statusOf(locked))?.measuring ?? null;

      if (measuring) {
        return { outcome: 'measuring', replayId: measuring };
      }

      const refusal = await this.refusalOfUnreadableStart(locked, ceiling);

      if (refusal) {
        return refusal;
      }

      const candidate = await this.live.taken(locked);
      const replayId = ReplayId.of(this.ids.generate());

      await this.replays.add(
        Replay.start({
          id: replayId,
          set: locked.snapshot,
          candidate: candidate.asReplayed,
          baseline: false,
          ceiling,
          repeats: TRACKING_REPEATS,
          at: this.clock.now(),
          by,
        }),
      );

      return { outcome: 'started', replayId };
    });
  }

  private async refusalOfUnreadableStart(
    set: ReplaySet,
    ceiling: Money,
  ): Promise<CalibrationStart | null> {
    const { minTasks, minSideTasks } = this.standard;
    const tasks = set.entries.length;
    const sides = await this.sideTasksOf(set);

    if (tasks < minTasks || !readsEitherSide(sides, this.standard)) {
      return {
        outcome: 'too-few-tasks',
        tasks,
        uncorrected: sides.uncorrectedTasks,
        sentBack: sides.sentBackTasks,
        minTasks,
        minSideTasks,
      };
    }

    const price = await this.priceOf(set, ceiling.currency);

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

    const needed = calibrationCost(price.perRun, minTasks);

    return needed.isWithin(ceiling)
      ? null
      : {
          outcome: 'ceiling-too-low',
          perRun: price.perRun,
          pricedFrom: price.from,
          needed,
          ceiling,
          minTasks,
        };
  }

  // What a run of the live config costs, from runs of that config only; null when the station has none.
  async priceOf(set: ReplaySet, currency: string): Promise<ConfigPrice | null> {
    const key = await this.liveKeyOf(set);

    if (!key) {
      return null;
    }

    const replays = await this.replays.ofSet(set.id);
    const replayed = liveCostPerRunOf(
      replays,
      await this.candidates.findMany(replays.map((each) => each.candidateId)),
      key.fingerprint,
      currency,
    );

    return configPriceOf(
      replayed,
      // Live runs of the same agent price it: a judge-only change leaves runs as they were.
      await this.liveRuns.of(set.station, key, currency),
      currency,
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
    key: LiveKey,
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
        measuresCalibration(each.outcome(), candidate)
      );
    });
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

  // A reading keeps the corrections known when it is measured; later ones count from the next.
  private measureOf(
    replay: Replay,
    originals: CalibrationOriginals,
  ): CalibrationMeasure {
    const outcome = replay.outcome();
    const verdicts = new Map(
      replay.entries.map((each) => [each.position, each.verdict]),
    );
    const verdictAt = (position: number) => verdicts.get(position) ?? null;

    return {
      replayId: replay.id,
      figures: calibrationFiguresOf(outcome, originals, verdictAt),
      passRule: calibrationPassRuleOf(outcome, originals, verdictAt),
      at: replay.endedAt ?? this.clock.now(),
    };
  }
}
