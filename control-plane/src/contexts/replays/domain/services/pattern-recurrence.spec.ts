import {
  dropsPattern,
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
  it('counts the seed’s replays of the pattern’s tasks apart from the other tasks', () => {
    expect(
      reproductionOf(AIM, [
        ...runs('a', true, false),
        ...runs('b', true, true),
        ...runs('x', false, true, false),
      ]),
    ).toEqual({ tasks: 2, shown: 3, scored: 4, otherShown: 1, otherScored: 3 });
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
