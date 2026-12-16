import { StationAsks } from '@maintenance/infrastructure/acl/station-asks.adapter';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  StationAskRow,
  StationAsksPlace,
  StationAsksRead,
} from '@work/application/ports/station-asks.port';
import { describe, expect, it } from 'vitest';

const AT = new Date('2027-01-14T20:14:11.919Z');

const PLACE = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  stationId: StationId.of('station_implementation'),
};

const rowOf = (next: StationAskRow['next']): StationAskRow => ({
  taskId: 'task_1',
  runId: 'run_1',
  position: 8,
  askedAt: AT,
  stationPosition: 3,
  suggestsDone: true,
  answer: { position: 9, at: AT },
  next,
});

describe('the asks of a station, as maintenance reads them', () => {
  it('reads what the station did after the answer, and passes on the place and the cap', async () => {
    const asked: [StationAsksPlace, StationAsksRead][] = [];
    const asks = new StationAsks({
      between: async (place, read) => {
        asked.push([place, read]);
        return {
          asks: [
            rowOf({
              runId: 'run_1',
              kind: 'passed',
              move: { by: 'run', toPosition: 4 },
            }),
            rowOf({ runId: 'run_1', kind: 'passed', move: null }),
            rowOf({
              runId: null,
              kind: 'passed',
              move: { by: 'person', toPosition: 4 },
            }),
            rowOf({ runId: 'run_1', kind: 'asked', move: null }),
            rowOf({ runId: 'run_1', kind: 'message', move: null }),
            rowOf(null),
          ],
          cut: false,
        };
      },
    });

    const read = await asks.askedBetween(PLACE, {
      after: AT,
      until: AT,
      asks: 10,
    });

    expect(asked).toEqual([
      [
        {
          workspaceId: 'ws_1',
          teamId: 'team_1',
          stationId: 'station_implementation',
        },
        { after: AT, until: AT, cap: 10 },
      ],
    ]);
    expect(
      read.kind === 'read' ? read.asks.map((each) => each.next) : [],
    ).toEqual([
      {
        runId: RunId.of('run_1'),
        followUp: { kind: 'passed', move: { byRun: true, toPosition: 4 } },
      },
      { runId: RunId.of('run_1'), followUp: { kind: 'passed', move: null } },
      {
        runId: null,
        followUp: { kind: 'passed', move: { byRun: false, toPosition: 4 } },
      },
      { runId: RunId.of('run_1'), followUp: { kind: 'asked' } },
      { runId: RunId.of('run_1'), followUp: { kind: 'other' } },
      null,
    ]);
    expect(read.kind === 'read' ? read.asks[0].taskId : null).toEqual(
      TaskId.of('task_1'),
    );
  });

  it('measures nothing on a read cut at its cap', async () => {
    const asks = new StationAsks({
      between: async () => ({ asks: [], cut: true }),
    });

    expect(
      await asks.askedBetween(PLACE, { after: AT, until: AT, asks: 10 }),
    ).toEqual({ kind: 'cut', cap: { most: 10, of: 'asks' } });
  });
});
