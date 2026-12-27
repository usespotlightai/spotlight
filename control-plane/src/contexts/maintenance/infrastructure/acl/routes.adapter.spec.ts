import type { SearchRoute } from '@maintenance/application/ports/routes.port';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { Routes } from '@maintenance/infrastructure/acl/routes.adapter';
import type { ProposedMemoriesPort } from '@memory/application/ports/proposed-memories.port';
import type {
  ProposedRetirement,
  RetirementProposalsPort,
} from '@memory/application/ports/retirement-proposals.port';
import type {
  ConfigRevertRequest,
  ConfigRevertsPort,
} from '@replays/application/ports/config-reverts.port';
import type {
  StationSearchAsk,
  StationSearchProgress,
  StationSearchRequest,
  StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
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
    'The agents at this station keep being corrected for the same thing: Agents polish out of order',
  evidence: null,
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
      partial<ConfigRevertsPort>({}),
    );

    expect(await routes.search(ROUTE)).toEqual({ outcome: 'requested' });
    expect(asked.map((each) => each.name)).toEqual([
      'pattern-9f1c2a3b-4d5e-6f70-8192-a3b4c5d6e7f8',
    ]);
  });

  it('asks for the search in the name of the person who filed the pattern, and of nobody when Spotlight filed it', async () => {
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
      partial<ConfigRevertsPort>({}),
    );

    await routes.search(ROUTE);
    await routes.search({ ...ROUTE, requester: null });

    expect(asked.map((each) => each.requester)).toEqual(['user_1', null]);
  });

  it('reads the config pull request of the change a search proposed, with its links as pull request links, and one that waits for its file (B2, DOP-15)', async () => {
    const at = new Date('2026-12-01T10:00:00.000Z');
    const answers: StationSearchProgress[] = [
      {
        state: 'proposed',
        pullRequest: {
          state: 'open',
          url: 'https://github.com/acme/config/pull/5',
          canary: null,
        },
      },
      {
        state: 'proposed',
        pullRequest: {
          state: 'blocked',
          url: null,
          reason: 'It waits for the file.',
          since: at,
          canary: null,
        },
      },
      {
        state: 'proposed',
        pullRequest: {
          state: 'closed',
          url: 'https://github.com/acme/config/pull/6',
          reason: 'Closed.',
          canary: { verdict: 'hurt', confidence: 'high', at, from: 'canary' },
        },
      },
      {
        state: 'proposed',
        pullRequest: {
          state: 'merged',
          url: 'https://github.com/acme/config/pull/7',
          repository: 'acme/config',
          path: 'delivery.tf',
          mergedAt: at,
          basedOn: 'e'.repeat(64),
          proposing: 'f'.repeat(64),
          appliedAt: at,
          revert: { at, by: null, reason: null },
          canary: null,
        },
      },
    ];
    const routes = new Routes(
      partial<StationSearchRequestsPort>({
        progress: async () => answers.shift() ?? { state: 'gone' },
      }),
      partial<ProposedMemoriesPort>({}),
      partial<RetirementProposalsPort>({}),
      partial<ConfigRevertsPort>({}),
    );
    const progress = () =>
      routes.progress({
        patternId: ROUTE.patternId,
        workspaceId: ROUTE.workspaceId,
        stationId: ROUTE.stationId,
      });

    expect(await progress()).toEqual({
      state: 'proposed',
      pullRequest: {
        state: 'open',
        url: PullRequestUrl.of('https://github.com/acme/config/pull/5'),
      },
    });
    expect(await progress()).toEqual({
      state: 'proposed',
      pullRequest: {
        state: 'blocked',
        reason: 'It waits for the file.',
        since: at,
      },
    });
    expect(await progress()).toEqual({
      state: 'proposed',
      pullRequest: {
        state: 'closed',
        reason: 'Closed.',
        canary: {
          pullRequest: PullRequestUrl.of(
            'https://github.com/acme/config/pull/6',
          ),
          verdict: 'hurt',
          confidence: 'high',
          at,
          from: 'canary',
        },
      },
    });
    expect(await progress()).toEqual({
      state: 'proposed',
      pullRequest: {
        state: 'merged',
        url: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
        repository: 'acme/config',
        path: 'delivery.tf',
        mergedAt: at,
        basedOn: 'e'.repeat(64),
        fingerprint: 'f'.repeat(64),
        appliedAt: at,
        revert: { at, by: null, reason: null },
      },
    });
  });

  it('passes the pattern signal and where it was found as plain values, or none', async () => {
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
      partial<ConfigRevertsPort>({}),
    );

    await routes.search(ROUTE);
    await routes.search({
      ...ROUTE,
      evidence: {
        code: '{"mode":"context-pressure","share":0.6}',
        shows: 'The run uses 60% or more of its context window',
        gate: 'yes',
        proof: 'canary',
        unused: [],
        tasks: [TaskId.of('task_1')],
        runs: [{ runId: RunId.of('run_1'), taskId: TaskId.of('task_1') }],
        recent: { tasks: 3, days: 14 },
        countsToolErrors: false,
        lowersCost: false,
        claim: 'The run does the work.',
      },
    });

    expect(asked.map((each) => each.pattern)).toEqual([
      null,
      {
        code: '{"mode":"context-pressure","share":0.6}',
        shows: 'The run uses 60% or more of its context window',
        gate: 'yes',
        proof: 'canary',
        unused: [],
        tasks: ['task_1'],
        runs: [{ runId: 'run_1', taskId: 'task_1' }],
        recent: { tasks: 3, days: 14 },
        countsToolErrors: false,
        lowersCost: false,
        claim: 'The run does the work.',
      },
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
            waitsFor: 'team',
            comparedOn: null,
            handOver: null,
          };
        },
      }),
      partial<ProposedMemoriesPort>({}),
      partial<RetirementProposalsPort>({}),
      partial<ConfigRevertsPort>({}),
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
      waitsFor: 'team',
      comparedOn: null,
      handOver: null,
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
            : { outcome: 'proposed', retirementId: 'retirement_1' };
        },
      }),
      partial<ConfigRevertsPort>({}),
    );
    const route = {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      revisionId: 'revision_12',
      reason: 'Runs with it end no better.',
    };

    expect(await routes.retire(route)).toEqual({
      outcome: 'proposed',
      retirementId: 'retirement_1',
    });
    expect(proposed).toEqual([
      {
        workspaceId: 'ws_1',
        teamId: 'team_1',
        revisionId: 'revision_12',
        reason: 'Runs with it end no better.',
      },
    ]);

    refused = true;
    expect(await routes.retire(route)).toEqual({
      outcome: 'refused',
      reason: 'the memory is already retired',
    });
  });

  it('asks replays to revert a worse change by its link, and passes a refusal on', async () => {
    const asked: ConfigRevertRequest[] = [];
    let refused = false;
    const routes = new Routes(
      partial<StationSearchRequestsPort>({}),
      partial<ProposedMemoriesPort>({}),
      partial<RetirementProposalsPort>({}),
      partial<ConfigRevertsPort>({
        propose: async (request) => {
          asked.push(request);

          return refused
            ? { outcome: 'refused', reason: 'The change is no longer live.' }
            : { outcome: 'proposed', pullRequestId: 'cpr_2' };
        },
      }),
    );
    const route = {
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
    };

    expect(await routes.revert(route)).toEqual({ outcome: 'proposed' });
    expect(asked).toEqual([
      {
        workspaceId: 'ws_1',
        pullRequest: 'https://github.com/acme/config/pull/7',
      },
    ]);

    refused = true;
    expect(await routes.revert(route)).toEqual({
      outcome: 'refused',
      reason: 'The change is no longer live.',
    });
  });
});
