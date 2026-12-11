import { seedCalibrationTasks } from '@replays/domain/services/comparable-sample';
import { calibratingSeedOrderOf } from '@replays/domain/services/seed-order';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const task = (n: number) => TaskId.of(`task_${n}`);
const run = (n: number) => RunId.of(`run_${n}`);
const entryOf = (n: number) => ({ taskId: task(n), runId: run(n) });
const entries = Array.from({ length: 20 }, (_, n) => entryOf(n));

const aim = PatternAim.of({
  code: '{"mode":"failing-tool-call","failure":"f"}',
  shows: 'The run calls cat on a path that is not there',
  gate: 'yes',
  tasks: [task(17), task(18), task(19)],
  runs: [],
});

const split = {
  searched: entries.slice(0, 16),
  heldOut: entries.slice(16),
};

// Tasks 0-11 accepted as they were, none sent back: the pattern's tasks were never decided.
const originals = {
  uncorrected: new Set(entries.slice(0, 12).map((each) => each.runId.value)),
  sentBack: new Set<string>(),
};

describe('the order a calibrating seed replays in (R11-P3-15)', () => {
  it('replays the pattern’s tasks first, then its calibration’s, so it counts them toward what its calibration costs', () => {
    const calibration = entries.slice(0, 12).map((each) => each.taskId);
    const order = calibratingSeedOrderOf(split, aim, calibration);

    expect(order.slice(0, 3)).toEqual([task(17), task(18), task(19)]);
    expect(seedCalibrationTasks(order, entries, originals, 10)).toBe(13);
    expect(
      seedCalibrationTasks(
        calibratingSeedOrderOf(split, null, calibration),
        entries,
        originals,
        10,
      ),
    ).toBe(10);
  });
});
