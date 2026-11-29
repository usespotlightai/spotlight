import type {
  StationSearchRequest,
  StationSearchRequestOutcome,
  StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class StationSearchRequests implements StationSearchRequestsPort {
  constructor(private readonly tests: StationChangeTests) {}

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
}
