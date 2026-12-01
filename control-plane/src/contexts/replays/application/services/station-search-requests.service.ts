import type {
  StationSearchAsk,
  StationSearchProgress,
  StationSearchRequest,
  StationSearchRequestOutcome,
  StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { SearchResultWording } from '@replays/application/rendering/search-result-notice';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { isCutShort } from '@replays/domain/value-objects/search-stop-reason';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const progressOf = (search: Search, name: string): StationSearchProgress => {
  if (search.isActive || search.awaitsPick) {
    return { state: 'searching' };
  }

  const { pick, stopReason } = search;

  if (pick?.outcome === 'picked') {
    return { state: 'proposed' };
  }

  if (pick === null) {
    return stopReason !== null && isCutShort(stopReason)
      ? {
          state: 'ended',
          reason: SearchResultWording.endedWithoutChange({
            kind: 'stopped',
            reason: stopReason,
          }),
        }
      : { state: 'searching' };
  }

  return {
    state: 'ended',
    reason: SearchResultWording.endedWithoutChange({
      kind: 'declined',
      reason: pick.reason,
      stopReason,
      replayed: !search.dropped.some((each) => each.name.value === name),
    }),
  };
};

export class StationSearchRequests implements StationSearchRequestsPort {
  constructor(
    private readonly tests: StationChangeTests,
    private readonly searches: SearchRepository,
  ) {}

  async request(
    request: StationSearchRequest,
  ): Promise<StationSearchRequestOutcome> {
    const outcome = await this.tests.request({
      workspaceId: WorkspaceId.of(request.workspaceId),
      teamId: TeamId.of(request.teamId),
      lineId: LineId.of(request.lineId),
      stationId: StationId.of(request.stationId),
      requester: UserId.of(request.requester),
      mode: 'search',
      name: request.name,
      hypothesis: request.hypothesis,
      fields: {},
    });

    switch (outcome.outcome) {
      case 'started':
      case 'joined':
        return { outcome: outcome.outcome };
      case 'refused':
        return { outcome: 'refused', reason: outcome.reason };
      case 'invalid':
        return {
          outcome: 'refused',
          reason: outcome.problems.map((problem) => problem.reason).join('; '),
        };
    }
  }

  async progress(ask: StationSearchAsk): Promise<StationSearchProgress> {
    const workspaceId = WorkspaceId.of(ask.workspaceId);
    const newest = firstOf(
      (await this.searches.ofStation(StationId.of(ask.stationId)))
        .filter(
          (each) =>
            each.workspaceId.equals(workspaceId) &&
            each.requested.some((asked) => asked.name.value === ask.name),
        )
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()),
    );

    return newest ? progressOf(newest, ask.name) : { state: 'gone' };
  }
}
