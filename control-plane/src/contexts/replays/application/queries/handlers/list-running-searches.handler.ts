import type {
  RunningSearchDto,
  RunningSearchesDto,
} from '@replays/application/dto/running-searches.dto';
import type { RunnerSlotsPort } from '@replays/application/ports/runner-slots.port';
import type { ListRunningSearchesQuery } from '@replays/application/queries/list-running-searches.query';
import { SearchResultWording } from '@replays/application/rendering/search-result-notice';
import type { ReplaysAccess } from '@replays/application/services/replays-access.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { replayRunsAtOnce } from '@replays/domain/services/replay-dispatch';
import { progressOf } from '@replays/domain/services/replay-progress';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

const waitingFor = (search: Search): string | null => {
  const { gate } = search;
  const until = gate?.until ?? null;

  return search.waitsForGateTasks && gate && until
    ? SearchResultWording.waitingForGateTasks(gate.missing, gate.needed, until)
    : null;
};

export class ListRunningSearchesHandler implements QueryHandlerPort<
  ListRunningSearchesQuery,
  RunningSearchesDto
> {
  constructor(
    private readonly access: ReplaysAccess,
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly runnerSlots: RunnerSlotsPort,
  ) {}

  async execute(query: ListRunningSearchesQuery): Promise<RunningSearchesDto> {
    try {
      const access = await this.access.forTeam(query.teamId, query.principal);
      const running = [
        ...(await this.searches.activeOfTeam(access.teamId)),
        ...(await this.searches.waiting()).filter((each) =>
          each.teamId.equals(access.teamId),
        ),
      ].filter((each) => access.sees(each.station));
      const listed: RunningSearchDto[] = [];

      for (const search of running) {
        listed.push(
          this.viewOf(search, await this.replays.findMany(search.replayIds)),
        );
      }

      return {
        items: listed,
        replayRunsAtOnce: replayRunsAtOnce(
          await this.runnerSlots.of(access.workspaceId),
        ),
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private viewOf(search: Search, replays: readonly Replay[]): RunningSearchDto {
    return {
      searchId: search.id.value,
      lineId: search.station.lineId.value,
      stationId: search.station.stationId.value,
      state: search.current,
      trigger: search.trigger,
      objective: search.objective,
      startedAt: search.startedAt.toISOString(),
      progress: progressOf(replays),
      waitingFor: waitingFor(search),
    };
  }
}
