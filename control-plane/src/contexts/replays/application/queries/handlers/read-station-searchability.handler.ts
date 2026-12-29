import type { MoneyDto } from '@replays/application/dto/replays.dto';
import type { StationSearchabilityDto } from '@replays/application/dto/station-searchability.dto';
import type { JudgesPort } from '@replays/application/ports/judges.port';
import type { TrialableRunsPort } from '@replays/application/ports/trialable-runs.port';
import type { ReadStationSearchabilityQuery } from '@replays/application/queries/read-station-searchability.query';
import {
  ceilingRaiseView,
  moneyView,
} from '@replays/application/queries/views/replay-views';
import {
  calibrationPauseText,
  calibrationPauseTodo,
} from '@replays/application/rendering/calibration-pause.text';
import { judgeBudgetWaitText } from '@replays/application/rendering/judge-budget-wait.text';
import type { JudgeDraftFacts } from '@replays/application/rendering/judge-draft.text';
import { notSearchableText } from '@replays/application/rendering/not-searchable.text';
import {
  calibrationCaveatText,
  sentBackLackSaid,
} from '@replays/application/rendering/skip-advice';
import type { CheckSearchReadiness } from '@replays/application/services/check-search-readiness.service';
import type {
  JudgeProposals,
  StationDraft,
} from '@replays/application/services/judge-proposals.service';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import { UnknownStationError } from '@replays/domain/exceptions/unknown-station.error';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { JudgeBudgetWaitRepository } from '@replays/domain/repositories/judge-budget-wait.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { StationSearchScheduleRepository } from '@replays/domain/repositories/station-search-schedule.repository';
import {
  type CalibrationPause,
  pauseRaiseOf,
} from '@replays/domain/services/calibration-resume';
import { searchabilityCaveatOf } from '@replays/domain/services/calibration-status';
import { REPLAY_SET_PICKED_FROM } from '@replays/domain/services/replay-set-refresh';
import {
  notSearchableOf,
  searchableOf,
} from '@replays/domain/services/station-searchability';
import { judgeStatusOf } from '@replays/domain/value-objects/team-judge.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const pausedNeedOf = (pause: CalibrationPause): MoneyDto | null => {
  switch (pause.kind) {
    case 'month':
      return moneyView(pause.needed);
    case 'ceiling':
      return moneyView(pause.raiseTo);
    case 'unpriced':
      return null;
  }
};

export class ReadStationSearchabilityHandler implements QueryHandlerPort<
  ReadStationSearchabilityQuery,
  StationSearchabilityDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly sets: ReplaySetRepository,
    private readonly configs: StationConfigs,
    private readonly calibrations: Pick<
      ReplayCalibrations,
      'standard' | 'sentBackLackOf' | 'retryOf' | 'pauseOf'
    >,
    private readonly readiness: Pick<
      CheckSearchReadiness,
      'gatesAt' | 'liveRunsAwaitedAt'
    >,
    private readonly trialableRuns: Pick<
      TrialableRunsPort,
      'recentAt' | 'runSummaries'
    >,
    private readonly schedules: Pick<
      StationSearchScheduleRepository,
      'ofStation'
    >,
    private readonly pullRequests: Pick<
      ConfigPullRequestRepository,
      'raisesAt'
    >,
    private readonly waits: Pick<JudgeBudgetWaitRepository, 'atStation'>,
    private readonly judges: Pick<
      JudgeProposals,
      'isOn' | 'stationDraft' | 'declinedClaim'
    >,
    private readonly clock: ClockPort,
    private readonly teamJudges: JudgesPort,
  ) {}

  async execute(
    query: ReadStationSearchabilityQuery,
  ): Promise<StationSearchabilityDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      const station = await this.access.stationAt(access, query.stationId);
      const live = await this.configs.live(station.lineId, station.stationId);

      if (!live) {
        throw new UnknownStationError(query.stationId);
      }

      const set = await this.sets.ofStation(station.stationId);
      // The gates the schedule meets, so a station it refuses never reads as searchable.
      const gates = set
        ? await this.readiness.gatesAt(set, live.search?.objective ?? null)
        : null;
      const status = gates?.calibration ?? null;
      const runsToReplay = set?.entries.length ?? 0;
      const recentRuns =
        runsToReplay > 0
          ? []
          : await this.trialableRuns.recentAt(
              station.workspaceId,
              station.stationId,
              REPLAY_SET_PICKED_FROM,
            );
      const liveRunsAwaited =
        set && live.search?.enabled
          ? await this.readiness.liveRunsAwaitedAt(
              set,
              live.search.ceiling.currency,
            )
          : null;
      const reasons = notSearchableOf({
        searchesOn: live.search?.enabled === true,
        judged: live.scoring.judge.claims.length > 0,
        replayCheck: live.threshold !== null,
        runsToReplay,
        recentRuns,
        refusals: gates?.refusals ?? [],
        claimFlips: gates?.claimFlips ?? [],
        liveRunsAwaited,
      });
      const paused = set ? await this.calibrations.pauseOf(set) : null;
      const caveat =
        (gates?.refusals.length ?? 0) === 0 && liveRunsAwaited === null
          ? searchabilityCaveatOf(
              gates?.gate ?? null,
              status,
              this.calibrations.standard,
              live,
              paused !== null,
            )
          : null;
      const lack = set ? await this.calibrations.sentBackLackOf(set) : null;
      const retry =
        set && reasons.some((each) => each.kind === 'replay-uncalibrated')
          ? await this.calibrations.retryOf(set, status)
          : null;
      const raise = live.search?.enabled
        ? ((
            await this.schedules.ofStation(station.stationId)
          )?.ceilingRaiseUnder(live.search) ?? null)
        : null;
      const recorded = this.judges.isOn
        ? await this.waits.atStation(station.stationId)
        : null;
      const wait =
        recorded?.holdsUnder(live.search, this.clock.now()) === true
          ? recorded
          : null;
      const open = raise
        ? await this.pullRequests.raisesAt(station.stationId)
        : [];
      const judging = judgeStatusOf(
        await this.teamJudges.of(TeamId.of(query.teamId)),
      );
      const drafted =
        set && reasons.some((each) => each.kind === 'replay-off-live')
          ? await this.judges.stationDraft(set)
          : null;
      const draft =
        drafted && (await this.draftFacts(drafted, station.workspaceId));
      const declined =
        set &&
        reasons.some(
          (each) =>
            each.kind === 'replay-off-live' &&
            each.shortfalls.includes('sent-back'),
        )
          ? await this.judges.declinedClaim(set)
          : null;
      const pausedRaise = paused ? pauseRaiseOf(paused.pause) : null;

      return {
        stationId: station.stationId.value,
        searchable: searchableOf(reasons, runsToReplay),
        calibration: status?.kind ?? null,
        reasons: reasons.map((each) =>
          notSearchableText(
            each,
            retry,
            wait?.kind === 'proposal',
            draft,
            declined,
          ),
        ),
        caveat: caveat && calibrationCaveatText(caveat.caveat, caveat.progress),
        sentBackLack: lack && {
          ...lack,
          note: sentBackLackSaid(lack.tasks, lack.needed),
        },
        raise: ceilingRaiseView(raise, open),
        judgeWait: wait
          ? {
              kind: wait.kind,
              needed: moneyView(wait.needed),
              note: judgeBudgetWaitText(wait),
            }
          : null,
        paused: paused && {
          replayId: paused.replayId.value,
          kind: paused.pause.kind,
          needed: pausedNeedOf(paused.pause),
          note: calibrationPauseText(paused.pause),
          todo: calibrationPauseTodo(
            paused.pause,
            paused.holdsSearches && live.search?.enabled === true,
          ),
          raise: ceilingRaiseView(
            pausedRaise,
            pausedRaise
              ? await this.pullRequests.raisesAt(station.stationId)
              : [],
          ),
        },
        judge: judging,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // The draft with its runs' titles, and the config pull request of its last take.
  private async draftFacts(
    { draft, pullRequest, proposable }: StationDraft,
    workspaceId: WorkspaceId,
  ): Promise<JudgeDraftFacts> {
    const runs = [
      ...(draft.sentBack?.passed ?? []),
      ...(draft.accepted?.failed ?? []),
    ];
    const summaries =
      runs.length > 0
        ? await this.trialableRuns.runSummaries(workspaceId, runs)
        : [];

    return {
      draft,
      titles: new Map(summaries.map((each) => [each.runId.value, each.title])),
      proposable,
      pullRequest: pullRequest && {
        url: pullRequest.url?.value ?? null,
        state: pullRequest.current,
        reason: pullRequest.reason,
      },
    };
  }
}
