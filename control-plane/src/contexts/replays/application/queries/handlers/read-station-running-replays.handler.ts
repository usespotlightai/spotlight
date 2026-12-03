import type { StationRunningReplaysDto } from '@replays/application/dto/station-running-replays.dto';
import type { ReadStationRunningReplaysQuery } from '@replays/application/queries/read-station-running-replays.query';
import { moneyView } from '@replays/application/queries/views/replay-views';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// The station's search while it runs, and its replay checks whose replay is queued or running.
export class ReadStationRunningReplaysHandler implements QueryHandlerPort<
  ReadStationRunningReplaysQuery,
  StationRunningReplaysDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly searches: SearchRepository,
    private readonly checks: ReplayCheckRepository,
  ) {}

  async execute(
    query: ReadStationRunningReplaysQuery,
  ): Promise<StationRunningReplaysDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      await this.access.stationOn(access, query.lineId, query.stationId);
      const stationId = StationId.of(query.stationId);

      const [search, checks] = await Promise.all([
        this.searches.activeAtStation(stationId),
        this.checks.dispatchingAtStation(stationId),
      ]);

      return {
        search: search && {
          searchId: search.id.value,
          trigger: search.trigger,
          state: search.current,
          startedAt: search.startedAt.toISOString(),
          requested: search.requested.map((each) => each.name.value),
          spent: moneyView(search.spent),
          ceiling: moneyView(search.budget.ceiling),
        },
        checks: [...checks]
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((each) => ({
            checkId: each.id.value,
            pullRequest: each.ref.pullRequest,
            commit: each.ref.commit,
            startedAt: each.createdAt.toISOString(),
          })),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
