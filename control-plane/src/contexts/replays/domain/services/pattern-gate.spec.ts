import {
  gateTallyOf,
  gateDecides,
  patternGateOf,
  provenAimOf,
  signalDropOf,
  spentGateTasksOf,
} from '@replays/domain/services/pattern-gate';
import type { SignalledRun } from '@replays/domain/services/pattern-recurrence';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchGate } from '@replays/domain/value-objects/search-gate.vo';
import { SearchReplay } from '@replays/domain/value-objects/search-replay.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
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

  it('goes to a canary when it came too rarely to show on enough new tasks in time', () => {
    const rare = provenAimOf(at(3, 14), gate);

    expect(rare.proof).toBe('canary');
    expect(rare.tasks).toEqual(at(3, 14).tasks);
    expect(rare.recent).toEqual({ tasks: 3, days: 14 });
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
