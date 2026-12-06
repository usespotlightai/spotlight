import { checkPatternReadingOf } from '@replays/domain/services/check-pattern-reading';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const task = (n: number) => TaskId.of(`task_${n}`);

const aim = PatternAim.of({
  code: '{"mode":"failing-tool-call","failure":"f"}',
  shows: 'The run calls cat on a path that is not there',
  gate: 'yes',
  tasks: [task(0), task(1), task(2)],
  runs: [],
});

// shown on the first `shown` runs of tasks 0-2, twice each; task 9 is a control task that always shows it.
const runs = (shown: number) => [
  ...[0, 1, 2, 0, 1, 2].map((n, at) => ({
    taskId: task(n),
    shown: at < shown,
  })),
  { taskId: task(9), shown: true },
];

describe('checkPatternReadingOf (R7-5)', () => {
  it('passes a change that shows the pattern on fewer runs of its own tasks than the live config, and reads only those tasks', () => {
    expect(
      checkPatternReadingOf({
        aim,
        change: runs(1),
        live: runs(5),
        ended: true,
      }),
    ).toEqual({
      shows: aim.shows,
      tasks: 3,
      live: { shown: 5, scored: 6 },
      change: { shown: 1, scored: 6 },
      verdict: 'dropped',
    });
  });

  it('fails a change that does not cut it', () => {
    expect(
      checkPatternReadingOf({
        aim,
        change: runs(5),
        live: runs(5),
        ended: true,
      }).verdict,
    ).toBe('not-dropped');
  });

  it('says the live config did not show it when it did in fewer than half its replays, so only the live rate can prove a fix', () => {
    expect(
      checkPatternReadingOf({
        aim,
        change: runs(0),
        live: runs(2),
        ended: true,
      }).verdict,
    ).toBe('not-reproduced');
  });

  it('runs until both replays ended, and is unmeasured when no run of its tasks was scored', () => {
    expect(
      checkPatternReadingOf({ aim, change: [], live: runs(5), ended: false })
        .verdict,
    ).toBe('running');
    expect(
      checkPatternReadingOf({ aim, change: [], live: runs(5), ended: true })
        .verdict,
    ).toBe('unmeasured');
  });
});
