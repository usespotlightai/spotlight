import {
  everyRepeatBarOf,
  everyRepeatTestOf,
  showsOnEveryRepeat,
  signTestSizeOf,
} from '@replays/domain/services/every-repeat-bar';
import type { SignalledRun } from '@replays/domain/services/pattern-recurrence';
import { alphaOf, signTestOf } from '@replays/domain/services/sign-test';
import { GATE_REPEATS } from '@replays/domain/value-objects/search-gate.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const runs = (task: string, ...shown: boolean[]): SignalledRun[] =>
  shown.map((each) => ({ taskId: TaskId.of(task), shown: each }));

const ANY = { isPatternTask: () => true };

const choose = (n: number, k: number): number => {
  let value = 1;

  for (let each = 1; each <= k; each += 1) {
    value = (value * (n - k + each)) / each;
  }

  return value;
};

// The chance the sign test on `needed` fresh tasks passes a candidate exactly like the live config, which shows the pattern on a run with chance p.
const signPassChance = (
  p: number,
  needed: number,
  candidates: number,
): number => {
  const clean = (1 - p) ** GATE_REPEATS;
  const win = (1 - clean) * clean;
  let chance = 0;

  for (let wins = 0; wins <= needed; wins += 1) {
    for (let losses = 0; wins + losses <= needed; losses += 1) {
      const ties = needed - wins - losses;

      if (signTestOf({ wins, losses, ties }, candidates).passes) {
        chance +=
          choose(needed, wins) *
          choose(needed - wins, losses) *
          win ** (wins + losses) *
          (1 - 2 * win) ** ties;
      }
    }
  }

  return chance;
};

/**
 * The whole of gate (a) for one candidate no better than the live config, by
 * enumerating every outcome of the probe and the candidate on the probed tasks:
 * the smaller bar when the probe shows the pattern on every repeat, else the
 * sign test on fresh replays of `needed` tasks. Returns the chance it passes,
 * as a function of the rate p the failure shows at.
 */
const gatePassChanceOf = (
  needed: number,
  candidates: number,
  atMost = candidates,
): ((p: number) => number) => {
  const bar = everyRepeatBarOf({ needed, repeats: GATE_REPEATS, atMost });

  if (bar === null) {
    return (p) => signPassChance(p, needed, candidates);
  }

  const tasks = Array.from({ length: bar }, (_, at) => `t${at}`);
  const bits = bar * GATE_REPEATS;
  // By how many runs showed the pattern: the outcomes the smaller bar passes, and those that go on to the sign test.
  const passed = Array.from({ length: 2 * bits + 1 }, () => 0);
  const signed = Array.from({ length: 2 * bits + 1 }, () => 0);

  for (let outcome = 0; outcome < 2 ** (2 * bits); outcome += 1) {
    const shown = (at: number) => ((outcome >> at) & 1) === 1;
    const sideOf = (offset: number) =>
      tasks.flatMap((task, at) =>
        runs(
          task,
          ...Array.from({ length: GATE_REPEATS }, (_, repeat) =>
            shown(offset + at * GATE_REPEATS + repeat),
          ),
        ),
      );
    const probe = sideOf(0);
    let count = 0;

    for (let at = 0; at < 2 * bits; at += 1) {
      count += shown(at) ? 1 : 0;
    }

    if (
      !showsOnEveryRepeat(
        probe,
        tasks.map((each) => TaskId.of(each)),
        GATE_REPEATS,
      )
    ) {
      signed[count] = (signed[count] ?? 0) + 1;
    } else if (
      everyRepeatTestOf({
        aim: ANY,
        seed: probe,
        candidate: sideOf(bits),
        tasks: bar,
        instead: needed,
        repeats: GATE_REPEATS,
        candidates,
      }).passes
    ) {
      passed[count] = (passed[count] ?? 0) + 1;
    }
  }

  return (p) => {
    const sign = signPassChance(p, needed, candidates);

    return passed.reduce(
      (sum, each, count) =>
        sum +
        (each + (signed[count] ?? 0) * sign) *
          p ** count *
          (1 - p) ** (2 * bits - count),
      0,
    );
  };
};

describe('the smaller bar of gate (a)', () => {
  it('bounds the sign test on 6 tasks by its best case over how many tie', () => {
    // 5 wins of 5, with a tie, pass at 0.05.
    expect(signTestSizeOf(6, 1)).toBe(1 / 32);
    expect(signTestSizeOf(6, 2)).toBe(1 / 64);
    expect(signTestSizeOf(5, 1)).toBe(1 / 32);
    // At 0.05 / 4, not even 6 wins of 6 pass.
    expect(signTestSizeOf(6, 4)).toBe(0);
  });

  it('asks for 2 or 3 tasks instead of 6, enough for however many of the candidates it gates', () => {
    const barFor = (atMost: number) =>
      everyRepeatBarOf({ needed: 6, repeats: 2, atMost });

    expect(barFor(1)).toBe(2);
    expect(barFor(2)).toBe(2);
    // 1/256 + 1/64 is over 0.05 / 3.
    expect(barFor(3)).toBe(3);
    // 2 would do for 12 gated, but not if money left for only 3.
    expect(barFor(12)).toBe(3);
    expect(barFor(13)).toBe(3);
    expect(everyRepeatBarOf({ needed: 6, repeats: 1, atMost: 1 })).toBe(3);
  });

  it('has no smaller bar when the line asks for 2 tasks or fewer', () => {
    expect(everyRepeatBarOf({ needed: 2, repeats: 2, atMost: 1 })).toBe(null);
    expect(everyRepeatBarOf({ needed: 3, repeats: 2, atMost: 1 })).toBe(2);
  });

  it('holds alpha over the whole gate, smaller bar or sign test, for any rate the failure shows at', () => {
    for (const [candidates, atMost] of [
      [1, 1],
      [2, 2],
      [3, 3],
      [5, 5],
      [13, 13],
      // The bar is set before it knows how many it can afford to gate.
      [3, 12],
      [1, 12],
    ] as const) {
      const chanceAt = gatePassChanceOf(6, candidates, atMost);
      let worst = 0;

      for (let percent = 1; percent < 100; percent += 1) {
        worst = Math.max(worst, chanceAt(percent / 100));
      }

      expect(worst, `${candidates} candidates`).toBeLessThanOrEqual(
        alphaOf(candidates),
      );
      expect(worst).toBeGreaterThan(0);
    }
  });

  it('reads the probe as showing on every repeat only when no repeat of any task is clean', () => {
    const tasks = ['a', 'b'].map((each) => TaskId.of(each));

    expect(
      showsOnEveryRepeat(
        [...runs('a', true, true), ...runs('b', true, true)],
        tasks,
        2,
      ),
    ).toBe(true);
    expect(
      showsOnEveryRepeat(
        [...runs('a', true, true), ...runs('b', true, false)],
        tasks,
        2,
      ),
    ).toBe(false);
    // A run that left nothing to tell is no repeat shown.
    expect(
      showsOnEveryRepeat(
        [...runs('a', true, true), ...runs('b', true)],
        tasks,
        2,
      ),
    ).toBe(false);
    expect(showsOnEveryRepeat([], [], 2)).toBe(false);
    // Only the first repeats count, as the test reads them.
    expect(
      showsOnEveryRepeat(
        [...runs('a', true, true, false), ...runs('b', true, true)],
        tasks,
        2,
      ),
    ).toBe(true);
  });

  it('passes 2 tasks the live config failed on every repeat and the candidate on none, at the bound of the whole gate', () => {
    const seed = [...runs('a', true, true), ...runs('b', true, true)];
    const test = (candidate: SignalledRun[]) =>
      everyRepeatTestOf({
        aim: ANY,
        seed,
        candidate,
        tasks: 2,
        instead: 6,
        repeats: 2,
        candidates: 1,
      });

    expect(
      test([...runs('a', false, false), ...runs('b', false, false)]),
    ).toEqual({
      wins: 2,
      losses: 0,
      ties: 0,
      pValue: 1 / 256 + 1 / 32,
      candidates: 1,
      alpha: 0.05,
      passes: true,
    });
    expect(
      test([...runs('a', false, false), ...runs('b', false, true)]),
    ).toMatchObject({ wins: 1, losses: 1, ties: 0, passes: false });
    expect(
      test([...runs('a', false, false), ...runs('b', false)]),
    ).toMatchObject({ wins: 1, losses: 0, ties: 1, passes: false });
  });

  it('does not pass on fewer tasks than its bar', () => {
    expect(
      everyRepeatTestOf({
        aim: ANY,
        seed: runs('a', true, true),
        candidate: runs('a', false, false),
        tasks: 2,
        instead: 6,
        repeats: 2,
        candidates: 1,
      }).passes,
    ).toBe(false);
  });
});
