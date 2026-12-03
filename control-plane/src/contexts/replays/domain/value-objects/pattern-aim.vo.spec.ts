import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const aim = (gate: 'yes' | 'conditional' = 'yes') =>
  PatternAim.of({
    code: 'code',
    shows: 'The run uses 60% or more of its context window',
    gate,
    tasks: [TaskId.of('a'), TaskId.of('b')],
    runs: [{ runId: RunId.of('run_a'), taskId: TaskId.of('a') }],
  });

const seen = (
  shown: number,
  scored: number,
  otherShown = 0,
  otherScored = 10,
) => ({ tasks: Math.min(2, scored), shown, scored, otherShown, otherScored });

describe('the pattern a search aims at', () => {
  it('is task-bound when the seed shows it in at least half its replays of the pattern’s tasks, and a rate failure below', () => {
    expect(aim().failureKind).toBeNull();
    expect(aim().reproducedAs(seen(2, 4)).failureKind).toBe('task-bound');
    expect(aim().reproducedAs(seen(1, 4)).failureKind).toBe('rate');
    expect(aim().reproducedAs(seen(0, 0)).failureKind).toBe('unmeasured');
  });

  it('needs a conditional signal to show above the other tasks as well', () => {
    expect(aim('conditional').reproducedAs(seen(2, 4, 6, 10)).failureKind).toBe(
      'rate',
    );
    expect(aim('conditional').reproducedAs(seen(3, 4, 6, 10)).failureKind).toBe(
      'task-bound',
    );
  });

  it('refuses a pattern without tasks, runs of other tasks, or more shown than scored', () => {
    expect(() =>
      PatternAim.of({
        code: 'c',
        shows: 's',
        gate: 'yes',
        tasks: [],
        runs: [],
      }),
    ).toThrow(InvalidSearchError);
    expect(() =>
      PatternAim.of({
        code: 'c',
        shows: 's',
        gate: 'yes',
        tasks: [TaskId.of('a')],
        runs: [{ runId: RunId.of('r'), taskId: TaskId.of('z') }],
      }),
    ).toThrow(InvalidSearchError);
    expect(() => aim().reproducedAs(seen(5, 4))).toThrow(InvalidSearchError);
  });
});
