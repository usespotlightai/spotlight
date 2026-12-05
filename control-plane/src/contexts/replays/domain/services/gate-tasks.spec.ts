import { newGateTasksOf } from '@replays/domain/services/gate-tasks';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { SearchGate } from '@replays/domain/value-objects/search-gate.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const FROZEN = new Date('2026-12-01T00:00:00.000Z');
const STATION = StationId.of('station_build');

const aim = PatternAim.of({
  code: '{"mode":"failing-tool-call","failure":"f"}',
  shows: 'The run calls bash, and the call fails',
  gate: 'yes',
  tasks: [TaskId.of('task_pattern')],
  runs: [],
});

const live = (
  task: string | null,
  hoursAfter: number,
  input: { station?: StationId; unreplayable?: boolean } = {},
) => ({
  runId: RunId.of(`run_${task ?? 'none'}_${hoursAfter}`),
  taskId: task === null ? null : TaskId.of(task),
  stationId: input.station ?? STATION,
  unreplayableReason: input.unreplayable ? 'no-starting-point' : null,
  endedAt: new Date(FROZEN.getTime() + hoursAfter * 60 * 60 * 1000),
});

const waiting = (
  gate = SearchGate.of({ needed: 6, waitDays: 21 }).frozenAt(FROZEN),
) => ({
  aim,
  gate,
  station: { stationId: STATION },
  split: {
    searched: [{ taskId: TaskId.of('task_searched') }],
    heldOut: [{ taskId: TaskId.of('task_held') }],
  },
});

describe('the new tasks a waiting pattern search may gate on', () => {
  it('are runs at its station after the evidence was frozen, of tasks no proposer saw and no earlier gate spent, the newest run of each', () => {
    const found = newGateTasksOf({
      search: waiting(),
      runs: [
        live('task_new', 5),
        live('task_new', 3),
        live('task_other', 4),
        live('task_pattern', 6),
        live('task_searched', 6),
        live('task_held', 6),
        live('task_spent', 6),
        live('task_before', -1),
        live('task_elsewhere', 6, { station: StationId.of('station_other') }),
        live('task_stuck', 6, { unreplayable: true }),
        live(null, 6),
      ],
      firstRuns: new Set([
        'run_task_new_5',
        'run_task_new_3',
        'run_task_other_4',
      ]),
      spent: [TaskId.of('task_spent')],
    });

    expect(found.map((each) => [each.taskId.value, each.runId.value])).toEqual([
      ['task_new', 'run_task_new_5'],
      ['task_other', 'run_task_other_4'],
    ]);
  });

  it('take the station’s first run of a task, not the send-back or rebase round after it (DOP-60)', () => {
    const found = newGateTasksOf({
      search: waiting(),
      runs: [
        live('task_new', 5),
        live('task_new', 3),
        live('task_new', 1),
        live('task_retried', 2),
      ],
      firstRuns: new Set(['run_task_new_1']),
      spent: [],
    });

    expect(found.map((each) => each.runId.value)).toEqual(['run_task_new_1']);
  });

  it('leave out the tasks the gate holds already, and are none before it is frozen', () => {
    const gate = SearchGate.of({ needed: 6, waitDays: 21 })
      .frozenAt(FROZEN)
      .found([
        { taskId: TaskId.of('task_new'), runId: RunId.of('r'), at: FROZEN },
      ]);

    expect(
      newGateTasksOf({
        search: waiting(gate),
        runs: [live('task_new', 5)],
        firstRuns: new Set(['run_task_new_5']),
        spent: [],
      }),
    ).toEqual([]);
    expect(
      newGateTasksOf({
        search: waiting(SearchGate.of({ needed: 6, waitDays: 21 })),
        runs: [live('task_new', 5)],
        firstRuns: new Set(['run_task_new_5']),
        spent: [],
      }),
    ).toEqual([]);
  });
});
