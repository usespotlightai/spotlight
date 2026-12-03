import {
  gateTallyOf,
  patternGateOf,
  signalDropOf,
  spentGateTasksOf,
} from '@replays/domain/services/pattern-gate';
import type { SignalledRun } from '@replays/domain/services/pattern-recurrence';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const TASKS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

const aimAt = (code: string) =>
  PatternAim.of({
    code,
    shows: 'The run calls bash, and the call fails',
    gate: 'yes',
    tasks: TASKS.map((each) => TaskId.of(each)),
    runs: [],
  });

const AIM = aimAt('{"mode":"failing-tool-call","failure":"f"}');

const runs = (task: string, ...shown: boolean[]): SignalledRun[] =>
  shown.map((each) => ({ taskId: TaskId.of(task), shown: each }));

describe('gate (a) on a pattern', () => {
  it('wins a task the seed showed it on in a replay and the candidate in none, loses the reverse, and ties the rest', () => {
    const seed = [
      ...runs('a', true, false),
      ...runs('b', false, false),
      ...runs('c', true, true),
      ...runs('d', false, false),
      ...runs('x', true, true),
    ];
    const candidate = [
      ...runs('a', false, false),
      ...runs('b', false, true),
      ...runs('c', true, false),
      ...runs('d', false, false),
      ...runs('e', false, false),
      ...runs('x', false, false),
    ];

    expect(gateTallyOf(AIM, seed, candidate)).toEqual({
      wins: 1,
      losses: 1,
      ties: 2,
    });
  });

  it('compares as many runs a side, so a seed replayed three times does not win against one candidate replay by its count alone', () => {
    const seed = [
      ...runs('a', false, true, true),
      ...runs('b', false, false, true),
    ];
    const candidate = [...runs('a', false), ...runs('b', true)];

    expect(gateTallyOf(AIM, seed, candidate)).toEqual({
      wins: 0,
      losses: 1,
      ties: 1,
    });
  });

  it('passes on 6 held-out wins with 2 candidates gated, and flags a held-out drop under half the searched one', () => {
    const seed = TASKS.flatMap((task) => runs(task, true, true));
    const clear = (tasks: readonly string[]) =>
      tasks.flatMap((task) => runs(task, false, false));

    const proven = patternGateOf({
      aim: AIM,
      seed,
      searched: clear(['g']),
      heldOut: clear(TASKS.slice(0, 6)),
      candidates: 2,
    });

    expect(proven).toMatchObject({
      wins: 6,
      losses: 0,
      ties: 0,
      pValue: 1 / 64,
      alpha: 0.025,
      passes: true,
      searchedDrop: 1,
      heldOutDrop: 1,
      fitted: false,
    });

    const fitted = patternGateOf({
      aim: AIM,
      seed,
      searched: clear(['g']),
      heldOut: [
        ...runs('a', false, false),
        ...runs('b', true, true),
        ...runs('c', true, true),
      ],
      candidates: 1,
    });

    expect(fitted).toMatchObject({ wins: 1, passes: false, fitted: true });
    expect(fitted.heldOutDrop).toBeCloseTo(1 / 3, 10);
  });

  it('measures the drop as the share of runs on the paired pattern tasks, and nothing when none paired', () => {
    expect(
      signalDropOf(
        AIM,
        [...runs('a', true, true), ...runs('b', true, false)],
        [...runs('a', false, true), ...runs('b', false, false)],
      ),
    ).toBeCloseTo(0.5, 10);
    expect(signalDropOf(AIM, runs('a', true), runs('b', false))).toBeNull();
  });
});

describe('the tasks spent on gating a pattern', () => {
  const searchOf = (
    code: string,
    heldOut: readonly string[],
    gated = true,
  ) => ({
    aim: aimAt(code),
    heldOut: gated ? ['held'] : [],
    split: { heldOut: heldOut.map((each) => ({ taskId: TaskId.of(each) })) },
  });

  it('are the pattern tasks earlier searches for it held out and gated on, each once', () => {
    expect(
      spentGateTasksOf(
        [
          searchOf(AIM.code, ['a', 'x']),
          searchOf(AIM.code, ['a', 'b']),
          searchOf(AIM.code, ['c'], false),
          searchOf('{"mode":"other"}', ['d']),
          {
            aim: null,
            heldOut: ['held'],
            split: searchOf(AIM.code, ['e']).split,
          },
        ],
        AIM,
      ).map((each) => each.value),
    ).toEqual(['a', 'b']);
  });

  it('are none for a search that aims at no pattern', () => {
    expect(spentGateTasksOf([searchOf(AIM.code, ['a'])], null)).toEqual([]);
  });
});
