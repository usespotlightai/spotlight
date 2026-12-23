import type {
  CalibrationWaitingDto,
  EndedCalibrationDto,
  RunningCalibrationDto,
  RunningSearchDto,
  RunningSearchPlanDto,
  StationRunningReplaysDto,
} from '@replays/application/dto/station-running-replays.dto';
import type { SearchAskTitlesPort } from '@replays/application/ports/search-ask-titles.port';
import type { ReadStationRunningReplaysQuery } from '@replays/application/queries/read-station-running-replays.query';
import { moneyView } from '@replays/application/queries/views/replay-views';
import type { CalibrationWaits } from '@replays/application/services/calibration-waits.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplayJudgeSpendRepository } from '@replays/domain/repositories/replay-judge-spend.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchJudgeSpendRepository } from '@replays/domain/repositories/search-judge-spend.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  calibrationOutcomeOf,
  calibrationStopOf,
} from '@replays/domain/services/calibration-stop';
import { perRunOf } from '@replays/domain/services/comparable-sample';
import { calibratesStationNow } from '@replays/domain/services/kept-calibration';
import { replayCheckPlanOf } from '@replays/domain/services/replay-check-plan';
import {
  type SearchPlan,
  searchPatternStandingOf,
  searchPlanOf,
} from '@replays/domain/services/search-plan';
import {
  replaySpentSoFar,
  endedCalibrationsShownSince,
  searchSpentSoFar,
} from '@replays/domain/services/spent-so-far';
import type { CalibrationWait } from '@replays/domain/value-objects/calibration-wait';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const searchPlanView = (plan: SearchPlan): RunningSearchPlanDto => ({
  patternTasks: plan.patternTasks,
  otherTasks: plan.otherTasks,
  heldOutTasks: plan.heldOutTasks,
  repeats: plan.repeats,
  seedRepeats: plan.seedRepeats,
  candidates: plan.candidates,
  runs: plan.runs,
  expected: moneyView(plan.expected),
  judging: plan.judging && moneyView(plan.judging),
});

const waitingView = ({
  work,
  run,
}: CalibrationWait): CalibrationWaitingDto => ({
  work,
  reason: run.reason,
  since: run.since.toISOString(),
  quiet: run.quiet && {
    hosts: run.quiet.hosts,
    since: run.quiet.since?.toISOString() ?? null,
  },
  image: run.image?.value ?? null,
  until: run.until?.toISOString() ?? null,
  harness: run.harness?.value ?? null,
});

export class ReadStationRunningReplaysHandler implements QueryHandlerPort<
  ReadStationRunningReplaysQuery,
  StationRunningReplaysDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly searches: SearchRepository,
    private readonly checks: ReplayCheckRepository,
    private readonly sets: ReplaySetRepository,
    private readonly prices: Pick<ReplayCalibrations, 'priceOf' | 'statusOf'>,
    private readonly replays: ReplayRepository,
    private readonly searchJudging: SearchJudgeSpendRepository,
    private readonly replayJudging: ReplayJudgeSpendRepository,
    private readonly titles: SearchAskTitlesPort,
    private readonly waits: Pick<CalibrationWaits, 'of'>,
    private readonly clock: ClockPort,
  ) {}

  async execute(
    query: ReadStationRunningReplaysQuery,
  ): Promise<StationRunningReplaysDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      await this.access.stationOn(access, query.lineId, query.stationId);
      const stationId = StationId.of(query.stationId);

      const [search, checks, set, calibration] = await Promise.all([
        this.searches.activeAtStation(stationId),
        this.checks.dispatchingAtStation(stationId),
        this.sets.ofStation(stationId),
        this.calibrationAt(stationId),
      ]);
      const planOf = (check: ReplayCheck) => {
        if (!set?.id.equals(check.setId)) {
          return null;
        }

        const plan = replayCheckPlanOf(check, set.entries);

        return { ...plan, ceiling: moneyView(plan.ceiling) };
      };

      return {
        search: search && (await this.searchOf(search, set)),
        calibration,
        lastCalibration: calibration ? null : await this.endedAt(stationId),
        checks: [...checks]
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((each) => ({
            checkId: each.id.value,
            pullRequest: each.ref.pullRequest,
            commit: each.ref.commit,
            startedAt: each.createdAt.toISOString(),
            plan: planOf(each),
          })),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async searchOf(
    search: Search,
    set: ReplaySet | null,
  ): Promise<RunningSearchDto> {
    const asks = search.asks.map((each) => each.name.value);
    const [replays, judged, price, titles] = await Promise.all([
      this.replays.findMany(search.unendedReplays),
      this.searchJudging.ofSearches([search.id]),
      set ? this.prices.priceOf(set, search.budget.ceiling.currency) : null,
      this.titles.of(
        { workspaceId: search.workspaceId, teamId: search.teamId },
        asks,
      ),
    ]);

    return {
      searchId: search.id.value,
      trigger: search.trigger,
      state: search.current,
      calibrating: search.isCalibrating,
      startedAt: search.startedAt.toISOString(),
      requested: [
        ...search.requested.map((each) => each.name.value),
        ...asks.filter((each) => !titles.has(each)),
      ],
      askedFor: [...new Set(titles.values())],
      spent: moneyView(
        searchSpentSoFar(
          search,
          replays,
          judged.map((each) => each.spent),
        ),
      ),
      ceiling: moneyView(search.budget.ceiling),
      plan: searchPlanView(
        searchPlanOf(
          search,
          price?.kind === 'priced' ? price.judging : null,
          perRunOf(price),
        ),
      ),
      pattern: searchPatternStandingOf(search),
      ladder: search.ladderRungs,
    };
  }

  // The station's newest calibration while it replays or is paused at its ceiling: one outside a search, or a seed its search kept.
  private async calibrationAt(
    stationId: StationId,
  ): Promise<RunningCalibrationDto | null> {
    const dispatching = [
      ...(await this.replays.dispatchingAtStation(stationId)),
      ...(await this.replays.pausedAtStation(stationId)),
    ];
    const searches = await this.searches.findMany(
      dispatching.flatMap((each) => (each.searchId ? [each.searchId] : [])),
    );
    const calibrating = dispatching
      .filter((each) => calibratesStationNow(each, searches))
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());

    if (calibrating.length === 0) {
      return null;
    }

    const replay = calibrating[0];

    const [judged, waiting] = await Promise.all([
      this.replayJudging.ofReplays([replay.id]),
      this.waits.of(replay),
    ]);

    return {
      replayId: replay.id.value,
      startedAt: replay.startedAt.toISOString(),
      spent: moneyView(
        replaySpentSoFar(
          replay,
          judged.map((each) => each.spent),
        ),
      ),
      ceiling: moneyView(replay.ceiling),
      pausedAt: replay.pausedAt?.toISOString() ?? null,
      waiting: waiting && waitingView(waiting),
    };
  }

  // What the station's last calibration outside a search cost once it ended, and whether it read the station, while none runs.
  private async endedAt(
    stationId: StationId,
  ): Promise<EndedCalibrationDto | null> {
    const replay = await this.replays.newestCalibrationEndedAtStationSince(
      stationId,
      endedCalibrationsShownSince(this.clock.now()),
    );

    if (!replay?.calibratedOutsideSearch || !replay.endedAt) {
      return null;
    }

    const judged = await this.replayJudging.ofReplays([replay.id]);
    const set = await this.sets.find(replay.setId);
    const status = set && (await this.prices.statusOf(set));
    const stop = calibrationStopOf(replay);

    return {
      replayId: replay.id.value,
      endedAt: replay.endedAt.toISOString(),
      spent: moneyView(
        replaySpentSoFar(
          replay,
          judged.map((each) => each.spent),
        ),
      ),
      ceiling: moneyView(replay.ceiling),
      outcome: calibrationOutcomeOf(
        stop,
        replay.endedAt,
        status &&
          status.kind !== 'missing' &&
          status.kind !== 'too-few' &&
          status.kind !== 'stale'
          ? status.calibration
          : null,
        replay.stoppedBecause,
      ),
      rates:
        stop?.kind === 'mispriced'
          ? {
              measured: moneyView(stop.measured),
              planned: moneyView(stop.planned),
            }
          : null,
    };
  }
}
