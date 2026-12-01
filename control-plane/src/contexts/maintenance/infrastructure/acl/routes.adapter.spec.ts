import type { SearchRoute } from '@maintenance/application/ports/routes.port';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { Routes } from '@maintenance/infrastructure/acl/routes.adapter';
import type { ProposedMemoriesPort } from '@memory/application/ports/proposed-memories.port';
import type {
  ProposedRetirement,
  RetirementProposalsPort,
} from '@memory/application/ports/retirement-proposals.port';
import type {
  StationSearchAsk,
  StationSearchRequest,
  StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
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
      partial<StationSearchRequestsPort>({
        request: async (request) => {
          asked.push(request);
          return { outcome: 'started' };
        },
      }),
      partial<ProposedMemoriesPort>({}),
      partial<RetirementProposalsPort>({}),
    );

    expect(await routes.search(ROUTE)).toEqual({ outcome: 'requested' });
    expect(asked.map((each) => each.name)).toEqual([
      'pattern-9f1c2a3b-4d5e-6f70-8192-a3b4c5d6e7f8',
    ]);
  });

  it('asks where the search of a pattern is under the same candidate name it asked for', async () => {
    const asked: StationSearchAsk[] = [];
    const routes = new Routes(
      partial<StationSearchRequestsPort>({
        progress: async (ask) => {
          asked.push(ask);
          return {
            state: 'ended',
            reason: 'The station is no longer on the line.',
          };
        },
      }),
      partial<ProposedMemoriesPort>({}),
      partial<RetirementProposalsPort>({}),
    );

    expect(
      await routes.progress({
        patternId: ROUTE.patternId,
        workspaceId: ROUTE.workspaceId,
        stationId: ROUTE.stationId,
      }),
    ).toEqual({
      state: 'ended',
      reason: 'The station is no longer on the line.',
    });
    expect(asked).toEqual([
      {
        workspaceId: 'ws_1',
        stationId: 'station_1',
        name: 'pattern-9f1c2a3b-4d5e-6f70-8192-a3b4c5d6e7f8',
      },
    ]);
  });

  it('proposes retiring a memory and names the review it waits in, or passes on why the memory context refused', async () => {
    const proposed: ProposedRetirement[] = [];
    let refused = false;
    const routes = new Routes(
      partial({}),
      partial<ProposedMemoriesPort>({}),
      partial<RetirementProposalsPort>({
        propose: async (retirement) => {
          proposed.push(retirement);
          return refused
            ? { outcome: 'refused', reason: 'the memory is already retired' }
            : { outcome: 'proposed', upkeepId: 'upkeep_1' };
        },
      }),
    );
    const route = {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      memoryId: 'memory_12',
      reason: 'Runs with it end no better.',
    };

    expect(await routes.retire(route)).toEqual({
      outcome: 'proposed',
      upkeepId: 'upkeep_1',
    });
    expect(proposed).toEqual([
      {
        workspaceId: 'ws_1',
        teamId: 'team_1',
        memoryId: 'memory_12',
        reason: 'Runs with it end no better.',
      },
    ]);

    refused = true;
    expect(await routes.retire(route)).toEqual({
      outcome: 'refused',
      reason: 'the memory is already retired',
    });
  });
});
