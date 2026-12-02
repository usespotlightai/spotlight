import type {
  StationWindowRunsPort,
  WindowRunsRead,
} from '@insights/application/ports/station-window-runs.port';
import { StationRuns } from '@maintenance/infrastructure/acl/station-runs.adapter';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

describe('the runs of a station, as maintenance reads them', () => {
  it('asks the window of the station and gives each run its identities and agent config', async () => {
    const asked: unknown[] = [];
    const window: StationWindowRunsPort = {
      between: async (place, read: WindowRunsRead) => {
        asked.push([place, read]);
        return [
          {
            runId: 'run_1',
            taskId: 'task_1',
            beganAt: NOW,
            fingerprint: 'config_a',
            agentFingerprint: 'agent_a',
          },
        ];
      },
    };
    const read = { after: new Date(0), until: NOW, count: 11 };

    const runs = await new StationRuns(window).between(
      {
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        stationId: StationId.of('station_build'),
      },
      read,
    );

    expect(asked).toEqual([
      [
        { workspaceId: 'ws_1', teamId: 'team_1', stationId: 'station_build' },
        read,
      ],
    ]);
    expect(
      runs.map((each) => [
        each.runId.value,
        each.taskId.value,
        each.beganAt,
        each.fingerprint,
        each.agentFingerprint,
      ]),
    ).toEqual([['run_1', 'task_1', NOW, 'config_a', 'agent_a']]);
  });
});
