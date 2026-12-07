import type {
  RunningSearchPlanDto,
  StationRunningReplaysDto,
} from '@replays/application/dto/station-running-replays.dto';
import type { ReadStationRunningReplaysQuery } from '@replays/application/queries/read-station-running-replays.query';
import { moneyView } from '@replays/application/queries/views/replay-views';
import type { ReplayCalibrations } from '@replays/application/services/replay-calibrations.service';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { replayCheckPlanOf } from '@replays/domain/services/replay-check-plan';
import {
  type SearchPlan,
  searchPatternStandingOf,
  searchPlanOf,
} from '@replays/domain/services/search-plan';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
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

export class ReadStationRunningReplaysHandler implements QueryHandlerPort<
  ReadStationRunningReplaysQuery,
  StationRunningReplaysDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly searches: SearchRepository,
    private readonly checks: ReplayCheckRepository,
    private readonly sets: ReplaySetRepository,
    private readonly prices: Pick<ReplayCalibrations, 'priceOf'>,
  ) {}

  async execute(
    query: ReadStationRunningReplaysQuery,
  ): Promise<StationRunningReplaysDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      await this.access.stationOn(access, query.lineId, query.stationId);
      const stationId = StationId.of(query.stationId);

      const [search, checks, set] = await Promise.all([
        this.searches.activeAtStation(stationId),
        this.checks.dispatchingAtStation(stationId),
        this.sets.ofStation(stationId),
      ]);
      const price =
        search && set
          ? await this.prices.priceOf(set, search.budget.ceiling.currency)
          : null;
      const planOf = (check: ReplayCheck) => {
        if (!set?.id.equals(check.setId)) {
          return null;
        }

        const plan = replayCheckPlanOf(check, set.entries);

        return { ...plan, ceiling: moneyView(plan.ceiling) };
      };

      return {
        search: search && {
          searchId: search.id.value,
          trigger: search.trigger,
          state: search.current,
          startedAt: search.startedAt.toISOString(),
          requested: [...search.requested, ...search.asks].map(
            (each) => each.name.value,
          ),
          spent: moneyView(search.spent),
          ceiling: moneyView(search.budget.ceiling),
          plan: searchPlanView(
            searchPlanOf(
              search,
              price?.kind === 'priced' ? price.judging : null,
            ),
          ),
          pattern: searchPatternStandingOf(search),
        },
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
}
