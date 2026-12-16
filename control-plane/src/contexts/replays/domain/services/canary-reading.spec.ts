import {
  CANARY_LEAST_SETTLED,
  type CanaryRun,
  type CanaryTerms,
  canaryPatternRunsOf,
  canaryReadingOf,
} from '@replays/domain/services/canary-reading';
import { firstOf } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

const SHARE = 0.3;

const TERMS: CanaryTerms = {
  aim: 'no-worse',
  margin: 0.05,
  harmMargin: 0.05,
  alpha: 0.05,
  ceiling: 10,
  final: false,
};

// A seeded generator, so each run of the test sees the same draws.
const drawsFrom = (seed: number) => {
  let state = seed >>> 0;

  return (): number => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
};

const runsOf = (
  count: number,
  rates: { live: number; variant: number },
  seed = 7,
  over: Partial<CanaryRun> = {},
): CanaryRun[] => {
  const draw = drawsFrom(seed);

  return Array.from({ length: count }, (_, at) => {
    const arm = draw() < SHARE ? 'variant' : 'live';
    const rate = rates[arm];

    return {
      runId: `run_${at}`,
      arm,
      settled: true,
      sentBackOrHeld: draw() < rate,
      checkFailed: draw() < rate,
      pattern: null,
      cost: 1,
      ...over,
    };
  });
};

describe('the canary reading', () => {
  it('decides nothing before each arm has its least settled runs', () => {
    const runs = runsOf(40, { live: 0, variant: 0.9 });

    expect(canaryReadingOf(runs, TERMS, null).decision).toEqual({
      kind: 'continue',
    });
    expect(
      canaryReadingOf(
        runsOf(200, { live: 0.1, variant: 0.1 }, 7, { settled: false }),
        TERMS,
        null,
      ),
    ).toMatchObject({
      decision: { kind: 'continue' },
      live: { settled: 0 },
      guards: [],
    });
  });

  it('fails a variant clearly worse than live by more than the margin, early', () => {
    const reading = canaryReadingOf(
      runsOf(150, { live: 0.05, variant: 0.6 }),
      TERMS,
      null,
    );

    expect(reading.variant.settled).toBeGreaterThanOrEqual(
      CANARY_LEAST_SETTLED,
    );
    expect(reading.decision).toEqual({
      kind: 'fail',
      on: 'sent-back-or-held',
    });
    expect(reading.guards[0]?.lower).toBeGreaterThan(TERMS.margin);
  });

  it('passes a variant no worse than live once the bounds are inside the margin, and not before', () => {
    const early = canaryReadingOf(
      runsOf(200, { live: 0.05, variant: 0.05 }),
      TERMS,
      null,
    );
    const late = canaryReadingOf(
      runsOf(3_000, { live: 0.05, variant: 0.03 }),
      TERMS,
      null,
    );

    expect(early.decision).toEqual({ kind: 'continue' });
    expect(late.decision).toEqual({ kind: 'pass', confidence: 'high' });
    expect(late.guards.map((each) => each.guard)).toEqual([
      'sent-back-or-held',
      'check-failed',
    ]);
  });

  it('does not pass a few runs that saw no failure on a wide margin', () => {
    const quiet = canaryReadingOf(
      runsOf(60, { live: 0, variant: 0 }),
      { ...TERMS, margin: 0.25 },
      null,
    );

    expect(quiet.decision).toEqual({ kind: 'continue' });
  });

  it('centres on the arms’ rates however unevenly their runs settled', () => {
    const runs = runsOf(2_000, { live: 0.1, variant: 0.1 }).map((each, at) =>
      each.arm === 'variant' && at % 2 === 0
        ? { ...each, settled: false }
        : each,
    );
    const guard = firstOf(canaryReadingOf(runs, TERMS, null).guards);

    expect(guard).toBeDefined();
    expect(guard?.difference).toBeCloseTo(
      ((guard?.lower ?? 0) + (guard?.upper ?? 0)) / 2,
    );
    expect(Math.abs(guard?.difference ?? 1)).toBeLessThan(0.04);
  });

  it('reads the pattern as a guard only where its runs could be read, and degrades to the other guards where none could', () => {
    const unread = runsOf(3_000, { live: 0.05, variant: 0.03 });
    const read = unread.map((each, at) => ({
      ...each,
      pattern: at % 50 === 0,
    }));

    expect(canaryReadingOf(unread, TERMS, 'signal')).toMatchObject({
      patternFrom: null,
      decision: { kind: 'pass', confidence: 'high' },
    });
    expect(canaryReadingOf(read, TERMS, 'corrections')).toMatchObject({
      patternFrom: 'corrections',
      decision: { kind: 'pass', confidence: 'high' },
    });
  });

  it('passes without the pattern guard when one arm has no run it could read, but never without another guard', () => {
    const runs = runsOf(3_000, { live: 0.05, variant: 0.03 }).map((each) => ({
      ...each,
      pattern: each.arm === 'live' ? false : null,
    }));

    expect(canaryReadingOf(runs, TERMS, 'signal').decision).toEqual({
      kind: 'pass',
      confidence: 'high',
    });
  });

  it('fails a variant whose extra spend over live is surely over the ceiling, once both arms have enough costs', () => {
    const draw = drawsFrom(3);
    const runs = runsOf(200, { live: 0, variant: 0 }).map((each) => ({
      ...each,
      cost: (each.arm === 'variant' ? 2 : 1) + draw() * 0.2,
    }));
    const reading = canaryReadingOf(runs, TERMS, null);
    const early = canaryReadingOf(
      runs
        .slice(0, 30)
        .map((each) => (each.arm === 'live' ? { ...each, cost: 0.01 } : each)),
      TERMS,
      null,
    );

    expect(reading.extraCost).toBeCloseTo(reading.variant.costed, -1);
    expect(reading.extraCostAtLeast).toBeGreaterThan(TERMS.ceiling);
    expect(reading.decision).toEqual({ kind: 'fail', on: 'cost' });
    expect(early.decision).toEqual({ kind: 'continue' });
  });

  it('does not fail on cost a variant that costs as much as live, however heavy the tail of its costs', () => {
    let wronglyFailed = 0;
    const canaries = 100;

    for (let seed = 1; seed <= canaries; seed += 1) {
      const draw = drawsFrom(seed * 9_973);
      // A few runs cost forty times the rest, on either arm.
      const runs = runsOf(1_000, { live: 0, variant: 0 }, seed).map((each) => ({
        ...each,
        cost: draw() < 0.03 ? 40 : 1,
      }));

      for (let read = 60; read <= runs.length; read += 20) {
        if (
          canaryReadingOf(runs.slice(0, read), TERMS, null).decision.kind ===
          'fail'
        ) {
          wronglyFailed += 1;
          break;
        }
      }
    }

    expect(wronglyFailed / canaries).toBeLessThanOrEqual(0.05);
  });

  it('decides nothing while most of an arm’s runs have not settled', () => {
    const runs = runsOf(3_000, { live: 0.05, variant: 0.6 }).map((each, at) =>
      each.arm === 'variant' && at % 3 !== 0
        ? { ...each, settled: false }
        : each,
    );

    expect(canaryReadingOf(runs, TERMS, null).decision).toEqual({
      kind: 'continue',
    });
  });

  it('errs at most about alpha over many canaries of equal arms, however often each is read', () => {
    let wronglyFailed = 0;
    const canaries = 200;

    for (let seed = 1; seed <= canaries; seed += 1) {
      const runs = runsOf(600, { live: 0.1, variant: 0.1 }, seed * 7_919);

      for (let read = 40; read <= runs.length; read += 20) {
        const { guards } = canaryReadingOf(
          runs.slice(0, read),
          { ...TERMS, margin: 0 },
          null,
        );

        if (guards.some((each) => each.lower > 0)) {
          wronglyFailed += 1;
          break;
        }
      }
    }

    expect(wronglyFailed / canaries).toBeLessThanOrEqual(0.05);
  });

  it('rarely passes a variant worse than live by more than the margin, however often it is read', () => {
    let wronglyPassed = 0;
    const canaries = 200;

    for (let seed = 1; seed <= canaries; seed += 1) {
      const runs = runsOf(1_500, { live: 0.05, variant: 0.12 }, seed * 104_729);

      for (let read = 40; read <= runs.length; read += 40) {
        if (
          canaryReadingOf(runs.slice(0, read), TERMS, null).decision.kind ===
          'pass'
        ) {
          wronglyPassed += 1;
          break;
        }
      }
    }

    expect(wronglyPassed / canaries).toBeLessThanOrEqual(0.05);
  });

  it('errs at most about alpha on equal arms whose failed runs settle first, however often it is read', () => {
    let wronglyFailed = 0;
    const canaries = 200;

    for (let seed = 1; seed <= canaries; seed += 1) {
      const draw = drawsFrom(seed * 31_337);
      const runs = runsOf(600, { live: 0.1, variant: 0.1 }, seed * 7_919).map(
        (each) => ({
          ...each,
          settled: each.sentBackOrHeld || draw() < 0.85,
        }),
      );

      for (let read = 40; read <= runs.length; read += 20) {
        const { guards } = canaryReadingOf(
          runs.slice(0, read),
          { ...TERMS, margin: 0 },
          null,
        );

        if (guards.some((each) => each.lower > 0)) {
          wronglyFailed += 1;
          break;
        }
      }
    }

    expect(wronglyFailed / canaries).toBeLessThanOrEqual(0.05);
  });

  describe('aimed at a pattern', () => {
    const AIMED: CanaryTerms = { ...TERMS, aim: 'pattern', harmMargin: 0.1 };

    // Runs whose pattern shows at these rates per arm.
    const patterned = (
      count: number,
      quality: { live: number; variant: number },
      pattern: { live: number; variant: number },
      seed = 11,
    ): CanaryRun[] => {
      // A second, unrelated generator (mulberry32), so the pattern does not follow the arm's draws.
      let state = seed * 7_727;
      const next = (): number => {
        state = (state + 0x6d_2b_79_f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x1_0000_0000;
      };

      return runsOf(count, quality, seed).map((each) => ({
        ...each,
        pattern: next() < pattern[each.arm],
      }));
    };

    it('passes at high confidence once the pattern went down and every quality guard is inside the strict margin', () => {
      const reading = canaryReadingOf(
        patterned(
          4_000,
          { live: 0.05, variant: 0.05 },
          { live: 0.2, variant: 0 },
        ),
        AIMED,
        'signal',
      );

      expect(reading.decision).toEqual({ kind: 'pass', confidence: 'high' });
    });

    it('passes at medium confidence on the harm margin before the window ends, and not on a pattern that did not go down', () => {
      const runs = patterned(
        500,
        { live: 0.05, variant: 0.05 },
        { live: 0.3, variant: 0 },
      );
      const flat = patterned(
        500,
        { live: 0.05, variant: 0.05 },
        { live: 0.3, variant: 0.3 },
      );

      expect(canaryReadingOf(runs, AIMED, 'signal').decision).toEqual({
        kind: 'pass',
        confidence: 'medium',
      });
      expect(canaryReadingOf(flat, AIMED, 'signal').decision).toEqual({
        kind: 'continue',
      });
    });

    it('ends pattern-unclear at the window end when the pattern did not go down significantly, and unclear when a quality guard could not be bounded', () => {
      const flat = patterned(
        400,
        { live: 0.05, variant: 0.05 },
        { live: 0.05, variant: 0.05 },
      );
      const unbounded = patterned(
        400,
        { live: 0.05, variant: 0.12 },
        { live: 0.3, variant: 0 },
      );

      expect(
        canaryReadingOf(flat, { ...AIMED, final: true }, 'signal').decision,
      ).toEqual({ kind: 'pattern-unclear' });
      expect(
        canaryReadingOf(unbounded, { ...AIMED, final: true }, 'signal')
          .decision,
      ).toEqual({ kind: 'unclear' });
    });

    it('passes at the window end on the fixed horizon what its always-valid bounds could not yet', () => {
      const runs = patterned(
        300,
        { live: 0.05, variant: 0.05 },
        { live: 0.1, variant: 0 },
        5,
      );

      expect(canaryReadingOf(runs, AIMED, 'signal').decision).toEqual({
        kind: 'continue',
      });
      expect(
        canaryReadingOf(runs, { ...AIMED, final: true }, 'signal').decision,
      ).toEqual({ kind: 'pass', confidence: 'medium' });
    });

    it('is unclear at the window end without the pattern read on its signal, and never passes on cost over the ceiling', () => {
      const unread = runsOf(400, { live: 0.05, variant: 0.05 });
      const costly = patterned(
        4_000,
        { live: 0.05, variant: 0.05 },
        { live: 0.2, variant: 0 },
      ).map((each) =>
        each.arm === 'variant' ? { ...each, cost: 1.004 } : each,
      );

      expect(
        canaryReadingOf(unread, { ...AIMED, final: true }, 'signal').decision,
      ).toEqual({ kind: 'unclear' });
      expect(
        canaryReadingOf(
          patterned(
            400,
            { live: 0.05, variant: 0.05 },
            { live: 0.05, variant: 0.05 },
          ),
          { ...AIMED, final: true },
          'corrections',
        ).decision,
      ).toEqual({ kind: 'unclear' });
      expect(
        canaryReadingOf(costly, { ...AIMED, ceiling: 1 }, 'signal').decision
          .kind,
      ).not.toBe('pass');
    });
  });
});

describe('canaryPatternRunsOf (R11-P2-71)', () => {
  it('holds a variant run to the live arm’s settled runs, and a live run to none', () => {
    expect(
      canaryPatternRunsOf([
        { runId: 'live_1', taskId: 'task_1', arm: 'live', settled: true },
        { runId: 'live_2', taskId: 'task_2', arm: 'live', settled: false },
        {
          runId: 'variant_1',
          taskId: 'task_3',
          arm: 'variant',
          settled: false,
        },
      ]),
    ).toEqual([
      { runId: 'live_1', taskId: 'task_1' },
      { runId: 'live_2', taskId: 'task_2' },
      { runId: 'variant_1', taskId: 'task_3', against: ['live_1'] },
    ]);
  });

  it('holds a variant run to the absolute bar until the live arm settled a run', () => {
    expect(
      canaryPatternRunsOf([
        { runId: 'live_1', taskId: 'task_1', arm: 'live', settled: false },
        { runId: 'variant_1', taskId: 'task_3', arm: 'variant', settled: true },
      ]),
    ).toEqual([
      { runId: 'live_1', taskId: 'task_1' },
      { runId: 'variant_1', taskId: 'task_3' },
    ]);
  });
});
