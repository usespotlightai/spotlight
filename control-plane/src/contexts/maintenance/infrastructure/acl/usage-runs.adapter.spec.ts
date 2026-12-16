import type {
  StationRunUsage,
  StationRunUsagePort,
} from '@insights/application/ports/station-run-usage.port';
import { UsageRuns } from '@maintenance/infrastructure/acl/usage-runs.adapter';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { RunToolUsesPort } from '@work/application/ports/run-tool-uses.port';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-01T12:00:00.000Z');

const PLACE = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  stationId: StationId.of('station_build'),
};

const usage = (runId: string): StationRunUsage => ({
  runId,
  taskId: 'task_1',
  beganAt: NOW,
  succeeded: true,
  cost: null,
  tokens: { input: null, output: null, cacheRead: null, cacheWrite: null },
  context: null,
  model: null,
  effort: null,
  agentFingerprint: 'agent_a',
  skills: ['grafana'],
  skillsRead: [],
  memories: { briefed: [], duringRun: [] },
});

const RUNS: StationRunUsagePort = {
  baselineRuns: 20,
  latest: async () => [usage('run_1'), usage('run_2')],
  lastBefore: async () => [usage('run_1')],
  firstAfter: async () => [usage('run_2')],
};

describe('the usage runs of a station, as maintenance reads them', () => {
  it('gives each run the tools work dispatched it with and the ones it used, and none known for a run work does not know', async () => {
    const asked: (readonly string[])[] = [];
    const tools: RunToolUsesPort = {
      of: async (runIds) => {
        asked.push(runIds);
        return [{ runId: 'run_1', tools: ['checks'], used: [] }];
      },
    };
    const reads = new UsageRuns(RUNS, tools);

    const latest = await reads.latest(PLACE, {
      count: 60,
      kept: 'reads-known',
      undecided: 'left-out',
    });
    const before = await reads.lastBefore(PLACE, {
      count: 60,
      kept: 'reads-known',
      from: new Date(0),
      before: new Date(0),
      setups: [],
    });
    const after = await reads.firstAfter(PLACE, {
      count: 60,
      kept: 'reads-known',
      undecided: 'left-out',
      after: new Date(0),
      otherThan: null,
      notOn: null,
    });

    expect(asked).toEqual([['run_1', 'run_2'], ['run_1'], ['run_2']]);
    expect(
      latest.map((each) => [each.runId.value, each.tools, each.toolsUsed]),
    ).toEqual([
      ['run_1', ['checks'], []],
      ['run_2', [], null],
    ]);
    expect(before.map((each) => each.tools)).toEqual([['checks']]);
    expect(after.map((each) => each.toolsUsed)).toEqual([null]);
  });
});
