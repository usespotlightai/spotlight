import type { SearchRoute } from '@maintenance/application/ports/routes.port';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { Routes } from '@maintenance/infrastructure/acl/routes.adapter';
import type { ProposedMemoriesPort } from '@memory/application/ports/proposed-memories.port';
import type { StationSearchRequest } from '@replays/application/ports/station-search-requests.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const ROUTE: SearchRoute = {
  patternId: PatternId.of('9F1C2A3B-4D5E-6F70-8192-A3B4C5D6E7F8'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
  requester: UserId.of('user_1'),
  hypothesis:
    'People keep correcting the agents at this station for the same thing: Agents polish out of order',
};

describe('the routes of a pattern', () => {
  it('asks for a station search under a candidate name the search takes, one per pattern', async () => {
    const asked: StationSearchRequest[] = [];
    const routes = new Routes(
      {
        request: async (request) => {
          asked.push(request);
          return { outcome: 'started' };
        },
      },
      partial<ProposedMemoriesPort>({}),
    );

    expect(await routes.search(ROUTE)).toEqual({ outcome: 'requested' });
    expect(asked.map((each) => each.name)).toEqual([
      'pattern-9f1c2a3b-4d5e-6f70-8192-a3b4c5d6e7f8',
    ]);
  });
});
