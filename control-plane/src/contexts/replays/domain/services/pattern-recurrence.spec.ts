import {
  dropsPattern,
  patternTasksReplayed,
  patternDropOf,
  reproductionOf,
  type SignalledRun,
} from '@replays/domain/services/pattern-recurrence';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const AIM = PatternAim.of({
  code: '{"mode":"failing-tool-call","failure":"f"}',
  shows: 'The run calls bash, and the call fails',
  gate: 'yes',
  tasks: ['a', 'b', 'c'].map((each) => TaskId.of(each)),
  runs: [],
});

const runs = (task: string, ...shown: boolean[]): SignalledRun[] =>
  shown.map((each) => ({ taskId: TaskId.of(task), shown: each }));

describe('how often replays show a pattern', () => {
  it('knows whether the seed reproduces it once every pair of the pattern’s tasks ended, whatever the rest did (DOP-10)', () => {
    const entry = (task: string, repeat: number, hasEnded: boolean) => ({
      taskId: TaskId.of(task),
      repeat,
      hasEnded,
    });

    expect(
      patternTasksReplayed(AIM, [
        entry('a', 1, true),
        entry('a', 2, true),
        entry('a', 3, false),
        entry('x', 1, false),
      ]),
    ).toBe(true);
    expect(
      patternTasksReplayed(AIM, [entry('a', 1, true), entry('b', 2, false)]),
    ).toBe(false);
    expect(patternTasksReplayed(AIM, [entry('x', 1, true)])).toBe(false);
  });

  it('counts the seed’s replays of the pattern’s tasks apart from the other tasks, leaving out the held-out ones (DOP-52)', () => {
    expect(
      reproductionOf(
        AIM,
        [
          ...runs('a', true, false),
          ...runs('b', true, true),
          ...runs('x', false, true, false),
          ...runs('y', true, true, true),
        ],
        [TaskId.of('y')],
        [],
      ),
    ).toEqual({
      tasks: 2,
      shown: 3,
      scored: 4,
      otherShown: 1,
      otherScored: 3,
      otherTasks: 1,
      unstarted: 0,
    });
  });

  it('counts the seed’s runs of the pattern’s own tasks whose agent never started, leaving out held-out and other tasks (R9)', () => {
    expect(
      reproductionOf(
        AIM,
        runs('a', false),
        [TaskId.of('b')],
        ['a', 'a', 'b', 'x'].map((each) => TaskId.of(each)),
      ),
    ).toMatchObject({ shown: 0, scored: 1, unstarted: 2 });
  });

  it('compares a candidate with the seed on the pattern tasks both replayed, each task recurring in at least half its replays', () => {
    const seed = [
      ...runs('a', true, true),
      ...runs('b', true, false),
      ...runs('c', true, true),
    ];
    const candidate = [...runs('a', false), ...runs('b', false, true)];

    expect(patternDropOf(AIM, seed, candidate)).toEqual({
      tasks: 2,
      seedRecurs: 2,
      candidateRecurs: 1,
    });
  });

  it('keeps a candidate that recurs on at least 2 tasks fewer, or on at most half as many', () => {
    expect(dropsPattern({ tasks: 4, seedRecurs: 4, candidateRecurs: 2 })).toBe(
      true,
    );
    expect(dropsPattern({ tasks: 1, seedRecurs: 1, candidateRecurs: 0 })).toBe(
      true,
    );
    expect(dropsPattern({ tasks: 5, seedRecurs: 5, candidateRecurs: 4 })).toBe(
      false,
    );
    expect(dropsPattern({ tasks: 0, seedRecurs: 0, candidateRecurs: 0 })).toBe(
      false,
    );
  });
});
