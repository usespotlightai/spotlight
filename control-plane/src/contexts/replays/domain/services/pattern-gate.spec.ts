import { NOW, SEARCH_ID, sha256 } from '@replays/domain/replays.fake-spec';
import {
  classingTasksOf,
  gateDecides,
  gatedTasksOf,
  gatesOnNewTasks,
  gateTallyOf,
  heldOutCouldGate,
  heldOutGateOf,
  patternGateOf,
  pervadesSet,
  provenAimOf,
  requestedAimOf,
  signalDropOf,
  spentGateTasksOf,
} from '@replays/domain/services/pattern-gate';
import type { SignalledRun } from '@replays/domain/services/pattern-recurrence';
import {
  controlDrawOf,
  controlTasksOf,
} from '@replays/domain/services/search-proofs';
import { acceptedOf } from '@replays/domain/value-objects/accepted-reference.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { SearchGate } from '@replays/domain/value-objects/search-gate.vo';
import { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const TASKS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

const entriesOf = (tasks: readonly string[]): ReplaySetEntry[] =>
  tasks.map((task, at) =>
    ReplaySetEntry.of({
      runId: RunId.of(`run_${at}`),
      taskId: TaskId.of(task),
      endedAt: NOW,
      addedAt: NOW,
      reference: acceptedOf(RunId.of(`run_${at}`)),
    }),
  );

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

describe('gate (a) on prospective tasks', () => {
  const gateTasks = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'];
  const isGateTask = (taskId: TaskId) => gateTasks.includes(taskId.value);

  it('tallies the new tasks against the seed’s replays of them, not the pattern’s own tasks', () => {
    const gateSeed = gateTasks.flatMap((each) => runs(each, true, false));
    const candidate = gateTasks.flatMap((each) => runs(each, false, false));
    const gate = patternGateOf({
      aim: AIM,
      seed: runs('a', true, true),
      searched: runs('a', false, false),
      heldOut: [...candidate, ...runs('a', true, true)],
      candidates: 1,
      gate: { tasks: { isPatternTask: isGateTask }, seed: gateSeed },
    });

    expect(gate).toMatchObject({ wins: 6, losses: 0, ties: 0, passes: true });
    expect(gate.searchedDrop).toBe(1);
    expect(gate.heldOutDrop).toBe(0.5);
    expect(gate.fitted).toBe(false);
  });

  it('cannot pass on five new tasks at two candidates', () => {
    const five = gateTasks.slice(0, 5);
    const gate = patternGateOf({
      aim: AIM,
      seed: [],
      searched: [],
      heldOut: five.flatMap((each) => runs(each, false, false)),
      candidates: 2,
      gate: {
        tasks: { isPatternTask: isGateTask },
        seed: five.flatMap((each) => runs(each, true, true)),
      },
    });

    expect(gate).toMatchObject({ wins: 5, passes: false });
  });

  it('passes on 2 new tasks the live config showed the pattern on in every replay and the candidate in none, on the smaller bar (DOP-24)', () => {
    const two = gateTasks.slice(0, 2);
    const bar = {
      kind: 'every-repeat',
      tasks: 2,
      instead: 6,
      repeats: 2,
    } as const;
    const gateOf = (heldOut: readonly SignalledRun[]) =>
      patternGateOf({
        aim: AIM,
        seed: runs('a', true, true),
        searched: runs('a', false, false),
        heldOut,
        candidates: 1,
        gate: {
          tasks: { isPatternTask: isGateTask },
          seed: two.flatMap((each) => runs(each, true, true)),
          bar,
        },
      });

    const proven = gateOf(two.flatMap((each) => runs(each, false, false)));

    expect(proven).toMatchObject({
      wins: 2,
      losses: 0,
      ties: 0,
      pValue: 1 / 256 + 1 / 32,
      passes: true,
      bar,
    });
    expect(gateDecides(proven)).toBe(true);

    // Once in four replays is a loss, which the sign test would have called a tie.
    const once = gateOf([
      ...runs('n1', false, false),
      ...runs('n2', false, true),
    ]);

    expect(once).toMatchObject({ wins: 1, losses: 1, passes: false });
    expect(gateDecides(once)).toBe(true);

    const unread = gateOf(runs('n1', false, false));

    expect(unread).toMatchObject({ wins: 1, losses: 0, ties: 1 });
    expect(gateDecides(unread)).toBe(false);
  });

  it('keeps the sign test on its new tasks, saying so, when the probe had a clean repeat', () => {
    const gate = patternGateOf({
      aim: AIM,
      seed: [],
      searched: [],
      heldOut: gateTasks.flatMap((each) => runs(each, false, false)),
      candidates: 1,
      gate: {
        tasks: { isPatternTask: isGateTask },
        seed: gateTasks.flatMap((each) => runs(each, true, false)),
        bar: { kind: 'sign', tasks: 6, probed: 2 },
      },
    });

    expect(gate).toMatchObject({
      wins: 6,
      pValue: 1 / 64,
      passes: true,
      bar: { kind: 'sign', tasks: 6, probed: 2 },
    });
  });
});

describe('gate (a) on a station-wide pattern (DOP-52)', () => {
  const OWN = ['a', 'b', 'c'];
  const wideAim = PatternAim.of({
    code: '{"mode":"cost-outlier"}',
    shows: 'The run costs over three times the station’s median',
    gate: 'conditional',
    tasks: OWN.map((each) => TaskId.of(each)),
    runs: [],
  });
  const WIDE = wideAim.reproducedAs({
    tasks: 3,
    shown: 6,
    scored: 6,
    otherShown: 15,
    otherScored: 15,
    otherTasks: 5,
  });
  const heldOut = (count: number) =>
    Array.from({ length: count }, (_, at) => TaskId.of(`h${at}`));
  const everyRun = (tasks: readonly TaskId[], repeats: number) =>
    tasks.flatMap((task) =>
      runs(task.value, ...Array.from({ length: repeats }, () => true)),
    );
  const clean = (tasks: readonly TaskId[]) =>
    tasks.flatMap((task) => runs(task.value, false));

  it('counts no task for a pattern that is not station-wide', () => {
    expect(
      heldOutGateOf({
        aim: wideAim.reproducedAs({
          tasks: 3,
          shown: 6,
          scored: 6,
          otherShown: 1,
          otherScored: 15,
        }),
        heldOut: heldOut(3),
        seed: everyRun(heldOut(3), 3),
        repeats: 1,
        candidates: 1,
      }),
    ).toBeNull();
    expect(
      heldOutGateOf({
        aim: WIDE,
        heldOut: [],
        seed: [],
        repeats: 1,
        candidates: 1,
      }),
    ).toBeNull();
  });

  it('passes a candidate clean on 3 held-out tasks the live config showed it on every time, on the smaller bar, and fails it on one it showed', () => {
    const tasks = heldOut(3);
    const seed = [
      ...everyRun(
        OWN.map((each) => TaskId.of(each)),
        2,
      ),
      ...everyRun(tasks, 3),
    ];
    const gate = heldOutGateOf({
      aim: WIDE,
      heldOut: tasks,
      seed,
      repeats: 1,
      candidates: 1,
    });

    expect(gate?.bar).toEqual({
      kind: 'every-repeat',
      tasks: 3,
      instead: 3,
      repeats: 1,
    });

    const passed = patternGateOf({
      aim: WIDE,
      seed,
      searched: [],
      heldOut: clean(tasks),
      candidates: 1,
      gate,
    });

    expect(passed).toMatchObject({
      wins: 3,
      losses: 0,
      ties: 0,
      passes: true,
      stationWide: true,
    });
    expect(passed.pValue).toBeCloseTo(1 / 64);
    expect(
      patternGateOf({
        aim: WIDE,
        seed,
        searched: [],
        heldOut: [...clean(tasks.slice(1)), ...runs('h0', true)],
        candidates: 1,
        gate,
      }).passes,
    ).toBe(false);
  });

  it('keeps the sign test on enough held-out tasks, on a single one, or when the live config was clean on a replay of one', () => {
    const many = heldOut(6);
    const wide = heldOutGateOf({
      aim: WIDE,
      heldOut: many,
      seed: everyRun(many, 3),
      repeats: 1,
      candidates: 1,
    });

    expect(wide?.bar).toBeUndefined();
    expect(
      patternGateOf({
        aim: WIDE,
        seed: everyRun(many, 3),
        searched: [],
        heldOut: clean(many),
        candidates: 1,
        gate: wide,
      }),
    ).toMatchObject({ wins: 6, passes: true, stationWide: true });

    expect(
      heldOutGateOf({
        aim: WIDE,
        heldOut: heldOut(1),
        seed: everyRun(heldOut(1), 3),
        repeats: 2,
        candidates: 1,
      })?.bar,
    ).toBeUndefined();

    const few = heldOut(3);

    expect(
      heldOutGateOf({
        aim: WIDE,
        heldOut: few,
        seed: [...runs('h0', false, true, true), ...everyRun(few.slice(1), 3)],
        repeats: 1,
        candidates: 1,
      })?.bar,
    ).toBeUndefined();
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
    gate: null,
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
            gate: null,
          },
        ],
        AIM,
      ).map((each) => each.value),
    ).toEqual(['a', 'b']);
  });

  it('include the new tasks an earlier gate for the pattern replayed, also one it reopened after, not those it only waited for', () => {
    const at = new Date('2026-12-01T00:00:00.000Z');
    const task = (name: string) => ({
      taskId: TaskId.of(name),
      runId: RunId.of(`run_${name}`),
      at,
    });
    const replayed = (...names: string[]) =>
      SearchGate.of({ needed: names.length, waitDays: 21 })
        .frozenAt(at)
        .found(names.map(task))
        .replaying(
          names.map(task),
          SearchReplay.planned(ReplayId.of(`seed_${names.join()}`)),
          [
            {
              candidateId: CandidateId.of('candidate'),
              replay: SearchReplay.planned(ReplayId.of(`one_${names.join()}`)),
            },
          ],
        );
    const waited = SearchGate.of({ needed: 3, waitDays: 21 })
      .frozenAt(at)
      .found([task('n3')]);
    const reopened = SearchGate.reopened({
      needed: 3,
      waitDays: 21,
      keep: [CandidateId.of('candidate')],
      at,
      earlier: replayed('n4'),
    });
    const gated = (gate: SearchGate) => ({
      ...searchOf(AIM.code, [], false),
      gate,
    });

    expect(
      spentGateTasksOf(
        [
          gated(replayed('n1', 'n2')),
          gated(waited),
          gated(replayed('n1')),
          gated(reopened),
        ],
        AIM,
      ).map((each) => each.value),
    ).toEqual(['n1', 'n2', 'n4']);
  });

  it('are none for a search that aims at no pattern', () => {
    expect(spentGateTasksOf([searchOf(AIM.code, ['a'])], null)).toEqual([]);
  });
});

describe('how a pattern search proves its fix', () => {
  const at = (tasks: number, days: number) =>
    PatternAim.of({
      code: AIM.code,
      shows: AIM.shows,
      gate: 'yes',
      tasks: TASKS.map((each) => TaskId.of(each)),
      runs: [],
      recent: { tasks, days },
    });
  const gate = { needed: 6, waitDays: 21 };

  it('waits for new tasks when the pattern came often enough to show on enough of them within the wait', () => {
    expect(provenAimOf(at(6, 14), gate).proof).toBe('replay');
    expect(provenAimOf(AIM, gate).proof).toBe('replay');
  });

  it('waits for no new tasks for a person’s own fix, which its held-out evidence tasks gate at a quiet station (R7-5)', () => {
    const often = at(6, 14);

    expect(requestedAimOf(often, 'spotlight', gate)).toEqual(
      provenAimOf(often, gate),
    );
    expect(requestedAimOf(often, 'spotlight', gate).quiet).toBe(false);
    expect(requestedAimOf(often, 'person', gate).quiet).toBe(true);
    expect(requestedAimOf(often, 'person', gate).proof).toBe('replay');
  });

  it('waits for no new tasks when it came too rarely to show on enough of them in time, but replays its tasks so the seed can class it first (DOP-59)', () => {
    const rare = provenAimOf(at(3, 14), gate);

    expect(rare.proof).toBe('replay');
    expect(rare.quiet).toBe(true);
    expect(rare.tasks).toEqual(at(3, 14).tasks);
    expect(rare.recent).toEqual({ tasks: 3, days: 14 });
    expect(gatesOnNewTasks(rare)).toBe(false);
    expect(provenAimOf(rare, gate)).toBe(rare);
  });

  it('holds out none of the first two pattern tasks a quiet station’s set holds, so its seed classes the pattern on tasks gate (a) does not count (DOP-59)', () => {
    const rare = provenAimOf(at(3, 14), gate);
    const inSet = (...tasks: string[]) =>
      tasks.map((each) => ({ taskId: TaskId.of(each) }));

    expect(
      gatedTasksOf(rare, inSet('a', 'b', 'c', 'x')).map((each) => each.value),
    ).toEqual(['a', 'b']);
    expect(
      gatedTasksOf(rare, inSet('b', 'd', 'e', 'x')).map((each) => each.value),
    ).toEqual(['b', 'd']);
    expect(gatedTasksOf(AIM, inSet('x'))).toEqual(AIM.tasks);
    expect(gatedTasksOf(rare.forCanary(), inSet('a'))).toEqual([]);
  });

  it('keeps enough of a conditional signal’s own and other tasks searched, where the set has room, for its seed to class it station-wide (R11-P3-36)', () => {
    const conditional = PatternAim.of({
      code: AIM.code,
      shows: AIM.shows,
      gate: 'conditional',
      tasks: TASKS.map((each) => TaskId.of(each)),
      runs: [],
      quiet: true,
    });
    const inSet = (...tasks: string[]) =>
      tasks.map((each) => ({ taskId: TaskId.of(each) }));
    const set = inSet('a', 'b', 'c', 'd', 'x', 'y', 'z', 'w');

    expect(gatedTasksOf(conditional, set).map((each) => each.value)).toEqual([
      'a',
      'b',
    ]);
    expect(classingTasksOf(conditional, set).map((each) => each.value)).toEqual(
      ['c', 'x', 'y', 'z'],
    );
    expect(classingTasksOf(AIM.atQuietStation(), set)).toEqual([]);
    expect(classingTasksOf(conditional.forCanary(), set)).toEqual([]);
  });

  it('holds out a classing task only when the set has no other to hold out, so a small set is never refused for them (R11-P3-36)', () => {
    const quiet = PatternAim.of({
      code: AIM.code,
      shows: AIM.shows,
      gate: 'conditional',
      tasks: ['a', 'b', 'c', 'd'].map((each) => TaskId.of(each)),
      runs: [],
      quiet: true,
    });
    const splitOf = (tasks: readonly string[]) => {
      const set = entriesOf(tasks);
      const split = HeldOutSplit.tryDraw({
        searchId: SEARCH_ID,
        entries: set,
        hash: sha256,
        excluding: gatedTasksOf(quiet, set),
        keptIfRoom: classingTasksOf(quiet, set),
      });

      if (!(split instanceof HeldOutSplit)) {
        throw new Error(`refused: ${split}`);
      }

      return new Set(split.heldOut.map((each) => each.taskId.value));
    };
    const classing = ['c', 'x', 'y', 'z'];

    // 9 tasks hold out 3: d, w and v, never a classing task.
    expect(
      classing.filter((each) =>
        splitOf(['a', 'b', 'c', 'd', 'x', 'y', 'z', 'w', 'v']).has(each),
      ),
    ).toEqual([]);
    // 8 tasks hold out 3, with only d and w outside the kept ones: one classing task is held out, not the search refused.
    const small = splitOf(['a', 'b', 'c', 'd', 'x', 'y', 'z', 'w']);

    expect(small.has('d') && small.has('w')).toBe(true);
    expect(classing.filter((each) => small.has(each))).toHaveLength(1);
    expect(splitOf(['a', 'b', 'c', 'x', 'y', 'z']).size).toBe(2);
  });
});

describe('gate (a) on the held-out tasks at a quiet station (DOP-59)', () => {
  const quiet = PatternAim.of({
    code: AIM.code,
    shows: AIM.shows,
    gate: 'yes',
    tasks: ['a', 'b', 'c', 'd'].map((each) => TaskId.of(each)),
    runs: [],
    quiet: true,
  });
  const taskBound = quiet.reproducedAs({
    tasks: 2,
    shown: 4,
    scored: 4,
    otherShown: 0,
    otherScored: 10,
    otherTasks: 5,
  });
  const ids = (...tasks: string[]) => tasks.map((each) => TaskId.of(each));

  it('counts only the pattern’s own held-out tasks for a task-bound pattern, and none for one at a busy station', () => {
    const gate = heldOutGateOf({
      aim: taskBound,
      heldOut: ids('c', 'd', 'x', 'y'),
      seed: [...runs('c', true, true), ...runs('d', true, true)],
      repeats: 2,
      candidates: 1,
    });

    expect(gate?.bar).toMatchObject({ kind: 'every-repeat', tasks: 2 });
    expect(gate?.stationWide).toBeUndefined();
    expect(gate?.tasks.isPatternTask(TaskId.of('c'))).toBe(true);
    expect(gate?.tasks.isPatternTask(TaskId.of('x'))).toBe(false);
    expect(
      heldOutGateOf({
        aim: AIM.reproducedAs({
          tasks: 2,
          shown: 4,
          scored: 4,
          otherShown: 0,
          otherScored: 10,
        }),
        heldOut: ids('c', 'd'),
        seed: [],
        repeats: 2,
        candidates: 1,
      }),
    ).toBeNull();
  });

  it('could gate on five held-out tasks by the sign test, on two by the smaller bar, but not on one or on none of the pattern’s', () => {
    const could = (aim: PatternAim, ...heldOut: string[]) =>
      heldOutCouldGate({
        aim,
        heldOut: ids(...heldOut),
        repeats: 2,
        candidates: 1,
      });
    const wide = quiet.reproducedAs({
      tasks: 2,
      shown: 6,
      scored: 6,
      otherShown: 10,
      otherScored: 10,
      otherTasks: 5,
    });

    expect(wide.failureKind).toBe('station-wide');
    expect(could(wide, 'v', 'w', 'x', 'y', 'z')).toBe(true);
    expect(could(wide, 'x', 'y')).toBe(true);
    expect(could(wide, 'x')).toBe(false);
    expect(
      heldOutCouldGate({
        aim: wide,
        heldOut: ids('x'),
        repeats: 3,
        candidates: 1,
      }),
    ).toBe(false);
    // As many candidates as it may gate share alpha: 3 tasks of one repeat could gate 1, not 4.
    const shared = (candidates: number) =>
      heldOutCouldGate({
        aim: wide,
        heldOut: ids('x', 'y', 'z'),
        repeats: 1,
        candidates,
      });

    expect(shared(1)).toBe(true);
    expect(shared(4)).toBe(false);
    expect(could(taskBound, 'c', 'd')).toBe(true);
    expect(could(taskBound, 'x', 'y', 'z')).toBe(false);
    expect(
      could(
        quiet.reproducedAs({
          tasks: 2,
          shown: 1,
          scored: 4,
          otherShown: 0,
          otherScored: 10,
        }),
        'c',
        'd',
      ),
    ).toBe(false);
  });
});

describe('whether gate (a) could decide', () => {
  it('could when a win on every task that was not a tie would pass at the search’s share of alpha', () => {
    expect(gateDecides({ wins: 1, losses: 0, ties: 1, candidates: 1 })).toBe(
      false,
    );
    expect(gateDecides({ wins: 2, losses: 3, ties: 0, candidates: 1 })).toBe(
      true,
    );
    expect(gateDecides({ wins: 5, losses: 0, ties: 1, candidates: 2 })).toBe(
      false,
    );
    expect(gateDecides({ wins: 6, losses: 0, ties: 0, candidates: 2 })).toBe(
      true,
    );
  });
});

describe('a pattern on nearly every task of the set (R11-P1-77)', () => {
  // r11-c Implementation: 30 tasks in the set, 29 of them the CHANGELOG pattern's own, 14 searched by earlier searches, and none spent by an earlier gate for it.
  const SET = entriesOf(Array.from({ length: 30 }, (_, at) => `t${at}`));
  const OWN = SET.slice(0, 29).map((each) => each.taskId);
  const SEARCHED_BEFORE = SET.slice(0, 14).map((each) => each.taskId);
  const changelog = (tasks: readonly TaskId[] = OWN) =>
    PatternAim.of({
      code: '{"mode":"judged-claim","claim":"c"}',
      shows: 'The agent left out the CHANGELOG line',
      gate: 'conditional',
      tasks,
      runs: [],
    });
  const drawFor = (
    aim: PatternAim,
    entries: readonly ReplaySetEntry[],
    spent: readonly TaskId[] = [],
  ) =>
    HeldOutSplit.tryDraw({
      searchId: SEARCH_ID,
      entries,
      hash: sha256,
      excluding: [...gatedTasksOf(aim, entries), ...spent],
      keptIfRoom: classingTasksOf(aim, entries),
      searchedBefore: SEARCHED_BEFORE,
      control: controlDrawOf(
        aim,
        { needed: 6, discordance: 0.1, margin: 0.1, nullVariance: 0.1 },
        entries,
      ),
    });
  const drawn = (
    aim: PatternAim,
    entries: readonly ReplaySetEntry[],
    spent: readonly TaskId[] = [],
  ): HeldOutSplit => {
    const split = drawFor(aim, entries, spent);

    if (!(split instanceof HeldOutSplit)) {
      throw new Error(`refused: ${split}`);
    }

    return split;
  };
  const tasksOf = (entries: readonly { readonly taskId: TaskId }[]) =>
    new Set(entries.map((each) => each.taskId.value));

  it('holds out enough of its own tasks to start, where withholding them all left 1 of the 9 needed', () => {
    const aim = changelog();

    expect(pervadesSet(aim, SET)).toBe(true);
    expect(
      HeldOutSplit.tryDraw({
        searchId: SEARCH_ID,
        entries: SET,
        hash: sha256,
        excluding: aim.tasks,
        searchedBefore: SEARCHED_BEFORE,
      }),
    ).toBe('no-fresh');

    const split = drawn(aim, SET);

    expect(split.heldOutTasks).toBeGreaterThanOrEqual(9);
    expect(
      split.heldOut.filter((each) => aim.isPatternTask(each.taskId)).length,
    ).toBeGreaterThan(0);
  });

  it('never holds out a task the search agent sees', () => {
    const split = drawn(changelog(), SET);
    const heldOut = tasksOf(split.heldOut);

    expect(
      [...tasksOf(split.searched)].filter((each) => heldOut.has(each)),
    ).toEqual([]);
  });

  it('holds out no task an earlier gate for the pattern used', () => {
    const aim = changelog();
    const first = drawn(aim, SET);
    const spent = spentGateTasksOf(
      [{ aim, heldOut: ['held'], split: first, gate: null }],
      aim,
    );
    const again = tasksOf(drawn(aim, SET, spent).heldOut);

    expect(spent.length).toBeGreaterThan(0);
    expect(spent.filter((each) => again.has(each.value))).toEqual([]);
    // A search that never replayed its held-out tasks spent none.
    expect(
      spentGateTasksOf([{ aim, heldOut: [], split: first, gate: null }], aim),
    ).toEqual([]);
  });

  it('bounds gate (b) on every held-out task, and on those outside the pattern’s for one that leaves enough others', () => {
    expect(controlTasksOf(changelog(), SET)(OWN[0])).toBe(true);

    const half = changelog(SET.slice(0, 15).map((each) => each.taskId));

    expect(controlTasksOf(half, SET)(OWN[0])).toBe(false);
    expect(controlTasksOf(half, SET)(SET[20].taskId)).toBe(true);
  });

  it('keeps today’s rule for a pattern that leaves enough other tasks to hold out', () => {
    const half = changelog(SET.slice(0, 15).map((each) => each.taskId));
    const split = drawn(half, SET);

    expect(pervadesSet(half, SET)).toBe(false);
    expect(gatedTasksOf(half, SET)).toEqual(half.tasks);
    expect(split.heldOut.some((each) => half.isPatternTask(each.taskId))).toBe(
      false,
    );
    expect(pervadesSet(changelog().forCanary(), SET)).toBe(false);
    expect(pervadesSet(changelog().atQuietStation(), SET)).toBe(false);
    expect(controlTasksOf(changelog().atQuietStation(), SET)(OWN[0])).toBe(
      false,
    );
    expect(
      gatedTasksOf(changelog().atQuietStation(), SET).map((each) => each.value),
    ).toEqual(['t0', 't1']);
  });
});
