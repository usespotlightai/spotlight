import { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');

const TASK = {
  id: TaskId.of('task_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  title: 'Add the alert note',
  pullRequests: [
    { url: 'https://github.com/acme/api/pull/7', merged: true, closed: true },
  ],
};

describe('BaseMovedCauses', () => {
  it('asks commit order only of the heads the run moved, since one it left as found was pushed before it started (R11-P3-30)', async () => {
    const asked: (readonly string[])[] = [];

    await new BaseMovedCauses(
      {
        producingRuns: async () => [
          {
            runId: RUN,
            lineId: TASK.lineId,
            stationId: StationId.of('station_1'),
            orderedAt: new Date(Date.UTC(2026, 11, 12, 1, 5)),
            heads: [
              { folder: 'api', started: 'abc1234', ended: 'def5678' },
              { folder: 'docs', started: 'fed4321', ended: 'fed4321' },
            ],
            changed: [],
            pullRequestWrites: [],
          },
        ],
      },
      {
        of: async (_workspace, _pullRequests, heads) => {
          asked.push(heads);
          return [];
        },
      },
    ).of(TASK, RUN, new Date(Date.UTC(2026, 11, 12, 8, 23)));

    expect(asked).toEqual([['def5678']]);
  });
});
