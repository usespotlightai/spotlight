import {
  catastropheBoundOf,
  controlSizingAt,
  controlSizingOf,
  isUnbounded,
  t95Of,
} from '@replays/domain/services/catastrophe-bound';
import type { ControlSizing } from '@replays/domain/value-objects/candidate-proof';
import { describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

const pairs = (losses: readonly number[]) =>
  losses.map((loss) => ({ candidate: 1 - loss, baseline: 1 }));

describe('t95Of', () => {
  it('reads the one-sided 95% Student t quantile, the wider row between rows, and z past 120', () => {
    expect(t95Of(1)).toBe(6.314);
    expect(t95Of(9)).toBe(1.833);
    expect(t95Of(35)).toBe(1.697);
    expect(t95Of(120)).toBe(1.658);
    expect(t95Of(500)).toBe(1.645);
    expect(t95Of(0)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('controlSizingOf', () => {
  it('says when it assumed the A/A discordance rather than read it (R10-30)', () => {
    expect(controlSizingOf(0.2, 0.25, TWO_A_SIDE, true)).toMatchObject({
      discordance: 0.2,
      assumed: true,
    });
    expect(controlSizingOf(0.2, 0.25, TWO_A_SIDE)).not.toHaveProperty(
      'assumed',
    );
    expect(
      controlSizingAt({ discordance: 0.2, assumed: true }, 0.25, TWO_A_SIDE),
    ).toEqual(controlSizingOf(0.2, 0.25, TWO_A_SIDE, true));
    expect(
      controlSizingAt({ discordance: 0.1, assumed: false }, 0.25, TWO_A_SIDE),
    ).toEqual(controlSizingOf(0.1, 0.25, TWO_A_SIDE));
  });

  it('sizes the control tasks so a candidate like the live config passes the margin four times in five', () => {
    // tidepool's Implementation calibration: 3 of 28 tasks discordant.
    expect(controlSizingOf(0.107, 0.25, TWO_A_SIDE).needed).toBe(7);
    expect(controlSizingOf(0.2, 0.25, TWO_A_SIDE).needed).toBe(12);
    expect(controlSizingOf(0.33, 0.25, TWO_A_SIDE).needed).toBe(18);
    expect(controlSizingOf(0.2, 0.1, TWO_A_SIDE).needed).toBeGreaterThan(50);
  });

  it('asks for more tasks when each side replays a task once, its success a single 0 or 1', () => {
    const once = { candidate: 1, seed: 1 };

    expect(controlSizingOf(0.107, 0.25, once)).toMatchObject({
      nullVariance: 0.107,
      needed: 12,
    });
    expect(
      controlSizingOf(0.107, 0.25, { candidate: 1, seed: 3 }).needed,
    ).toBeGreaterThan(controlSizingOf(0.107, 0.25, TWO_A_SIDE).needed);
  });

  it('floors a discordance measured as 0, and never asks for fewer than 5 tasks', () => {
    expect(controlSizingOf(0, 0.25, TWO_A_SIDE)).toEqual({
      margin: 0.25,
      discordance: 0,
      nullVariance: 0.025,
      needed: 5,
    });
    expect(controlSizingOf(0, 0.1, TWO_A_SIDE).needed).toBe(
      controlSizingOf(0.05, 0.1, TWO_A_SIDE).needed,
    );
  });
});

describe('catastropheBoundOf', () => {
  const sizing = controlSizingOf(0.1, 0.25, TWO_A_SIDE);

  it('holds a candidate like the live config, its spread floored at the A/A one', () => {
    const read = catastropheBoundOf(pairs(Array(10).fill(0)), sizing);

    expect(read).toMatchObject({ tasks: 10, loss: 0, verdict: 'held' });
    expect(read.bound).toBeCloseTo(1.833 * Math.sqrt(0.05 / 10), 10);
  });

  it('adds the t quantile times the standard error to the mean loss', () => {
    const read = catastropheBoundOf(
      pairs([1, 1, 0, 0, 0, 0, 0, 0, 0, 0]),
      sizing,
    );
    const variance = (2 * 0.8 ** 2 + 8 * 0.2 ** 2) / 9;

    expect(read.loss).toBeCloseTo(0.2, 10);
    expect(read.bound).toBeCloseTo(0.2 + 1.833 * Math.sqrt(variance / 10), 10);
    // A loss under the margin whose bound is over it proves nothing either way (R10-26).
    expect(read.verdict).toBe('underpowered');
  });

  it('is underpowered, not broken, when the bound stays over the margin on many tasks and the loss is under it (R10-26)', () => {
    const read = catastropheBoundOf(
      pairs(
        Array.from({ length: 4 }, () => [1, 1, 0, 0, 0, 0, 0, 0, 0, 0]).flat(),
      ),
      sizing,
    );

    expect(read.loss).toBeCloseTo(0.2, 10);
    expect(read.bound).toBeGreaterThan(0.25);
    expect(read.verdict).toBe('underpowered');
  });

  // The verdict on k of n tasks lost, for k from 0 to n: held, then underpowered, then broken, and never back.
  const verdictsOf = (tasks: number, sizing: ControlSizing): string =>
    Array.from({ length: tasks + 1 }, (_, lost) =>
      catastropheBoundOf(
        pairs(
          Array.from({ length: tasks }, (_, each) => (each < lost ? 1 : 0)),
        ),
        sizing,
      ).verdict.charAt(0),
    ).join('');

  it.each([
    [
      'Test F B, 16 tasks',
      16,
      controlSizingOf(0.2, 0.25, { candidate: 1, seed: 3 }),
    ],
    [
      'margin 0.25, A/A noise at its floor',
      16,
      controlSizingOf(0, 0.25, { candidate: 3, seed: 3 }),
    ],
    [
      'margin 0.15, A/A noise at its floor',
      30,
      controlSizingOf(0, 0.15, { candidate: 3, seed: 3 }),
    ],
    [
      'margin 0.10, A/A noise at its floor',
      40,
      controlSizingOf(0, 0.1, { candidate: 3, seed: 3 }),
    ],
    ['margin 0.10, low A/A noise', 60, controlSizingOf(0.05, 0.1, TWO_A_SIDE)],
  ])(
    'reads worse as more tasks are lost, never better (%s)',
    (_, tasks, sizing) => {
      const verdicts = verdictsOf(tasks, sizing);

      expect(verdicts).toMatch(/^h*u*b+$/);
      expect(verdicts.indexOf('b')).toBe(
        Math.ceil(sizing.margin * tasks - 1e-9),
      );
    },
  );

  it('is underpowered, not broken, when a loss under the margin spreads too widely for the tasks compared (R10-26)', () => {
    // Test F B Code Review, round 10: 16 control tasks, a loss of 0.156, the bound 0.44.
    const read = catastropheBoundOf(
      pairs([1, 1, 1, 0.5, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      controlSizingOf(0.2, 0.25, { candidate: 1, seed: 3 }),
    );

    expect(read.loss).toBeCloseTo(0.15625, 10);
    expect(read.tasks).toBeGreaterThanOrEqual(read.needed);
    expect(read.bound).toBeGreaterThan(0.25);
    expect(read.verdict).toBe('underpowered');
  });

  it('is underpowered below the tasks it needs, however much it lost (R10-31)', () => {
    expect(catastropheBoundOf(pairs([1, 0]), sizing).verdict).toBe(
      'underpowered',
    );
    expect(catastropheBoundOf(pairs([0, 0, 0]), sizing)).toMatchObject({
      tasks: 3,
      verdict: 'underpowered',
    });
    expect(catastropheBoundOf([], sizing)).toMatchObject({
      tasks: 0,
      loss: null,
      bound: null,
      verdict: 'underpowered',
    });
  });

  // Test F B Code Review, round 10: the same change held at 05:49 and broke at 04:33 on one draw each (R10-31).
  const TEST_F_B = controlSizingOf(0.2, 0.25, { candidate: 1, seed: 3 });

  it.each([
    ['Test F B, A/A 0.20, margin 0.25', TEST_F_B],
    ['A/A at its floor, margin 0.25', controlSizingOf(0, 0.25, TWO_A_SIDE)],
    ['A/A 0.33, margin 0.25', controlSizingOf(0.33, 0.25, TWO_A_SIDE)],
    ['A/A 0.10, margin 0.10', controlSizingOf(0.1, 0.1, TWO_A_SIDE)],
  ])(
    'never holds or breaks on fewer control tasks than the A/A noise needs, whatever was lost (%s)',
    (_, sized) => {
      for (let tasks = 0; tasks < sized.needed; tasks += 1) {
        for (let lost = 0; lost <= tasks; lost += 1) {
          for (const won of [0, tasks - lost]) {
            const losses = Array.from({ length: tasks }, (_, each) => {
              if (each < lost) {
                return 1;
              }

              return each < lost + won ? -1 : 0;
            });

            expect(catastropheBoundOf(pairs(losses), sized)).toMatchObject({
              tasks,
              verdict: 'underpowered',
            });
          }
        }
      }
    },
  );

  it('reads the 05:49 Test F B pass on its 9 held-out control tasks as underpowered, and holds the same losses on the tasks it needs (R10-31)', () => {
    const better = [-1, -1, 0, 0, 0, 0, 0, 0, 0];

    expect(TEST_F_B.needed).toBe(15);
    expect(catastropheBoundOf(pairs(better), TEST_F_B).verdict).toBe(
      'underpowered',
    );
    expect(
      catastropheBoundOf(pairs([...better, 0, 0, 0, 0, 0, 0]), TEST_F_B)
        .verdict,
    ).toBe('held');
  });

  it('breaks once it has the tasks it needs and the loss reaches the margin', () => {
    expect(
      catastropheBoundOf(pairs([1, 1, 1, 0, 0, 0, 0, 0, 0, 0]), sizing),
    ).toMatchObject({ tasks: 10, verdict: 'broken' });
  });

  it('counts a candidate that did better as a negative loss', () => {
    expect(
      catastropheBoundOf(pairs([-1, -0.5, 0, 0, 0, 0, 0, 0]), sizing),
    ).toMatchObject({ loss: -0.1875, verdict: 'held' });
  });
});

describe('isUnbounded', () => {
  const sizing = controlSizingOf(0.2, 0.25, { candidate: 1, seed: 3 });

  it('is underpowered on as many tasks as the A/A noise needs, with the bound over the margin (R10-26)', () => {
    const read = catastropheBoundOf(
      pairs([1, 1, 1, 0.5, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      sizing,
    );

    expect(isUnbounded(read)).toBe(true);
  });

  it('is not when too few tasks were compared, or the bound held or broke', () => {
    expect(isUnbounded(catastropheBoundOf(pairs([0, 0, 0]), sizing))).toBe(
      false,
    );
    expect(
      isUnbounded(
        catastropheBoundOf(pairs(Array.from({ length: 16 }, () => 0)), sizing),
      ),
    ).toBe(false);
    expect(isUnbounded(catastropheBoundOf(pairs([1, 0]), sizing))).toBe(false);
  });
});
