import type {
  MemoryRoute,
  RoutesPort,
  SearchOutcome,
  SearchRoute,
} from '@maintenance/application/ports/routes.port';
import type { ProposedMemoriesPort } from '@memory/application/ports/proposed-memories.port';
import type { StationSearchRequestsPort } from '@replays/application/ports/station-search-requests.port';

const candidateNameOf = (route: SearchRoute): string =>
  `correction-pattern-${route.patternId.value}`
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .slice(0, 63);

export class Routes implements RoutesPort {
  constructor(
    private readonly searches: StationSearchRequestsPort,
    private readonly memories: ProposedMemoriesPort,
  ) {}

  async search(route: SearchRoute): Promise<SearchOutcome> {
    const outcome = await this.searches.request({
      workspaceId: route.workspaceId.value,
      teamId: route.teamId.value,
      lineId: route.lineId.value,
      stationId: route.stationId.value,
      requester: route.requester.value,
      name: candidateNameOf(route),
      hypothesis: `People keep correcting the agents at this station for the same thing: ${route.summary}`,
    });

    return outcome.outcome === 'refused'
      ? { outcome: 'refused', reason: outcome.reason }
      : { outcome: 'requested' };
  }

  remember(route: MemoryRoute): Promise<string> {
    return this.memories.propose({
      workspaceId: route.workspaceId.value,
      teamId: route.teamId.value,
      lineId: route.lineId.value,
      taskId: route.taskId.value,
      runId: route.runId.value,
      notes: route.notes,
      body: route.summary,
    });
  }
}
