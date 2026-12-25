import {
  changeOutcomeOf,
  changeVerdictOf,
  earlyChangeVerdictOf,
  harmVerdictOf,
} from '@maintenance/domain/services/config-change-verdict';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-01T10:00:00.000Z');

const verdictOf = (before: [number, number], after: [number, number]) =>
  changeVerdictOf(
    { count: before[0], runs: before[1] },
    { count: after[0], runs: after[1] },
    AT,
    'recurrences',
  );

const runsVerdictOf = (before: [number, number], after: [number, number]) =>
  changeVerdictOf(
    { count: before[0], runs: before[1] },
    { count: after[0], runs: after[1] },
    AT,
    'runs',
  );

describe('the verdict on a pattern that counts the runs that showed it (R11-P3-35)', () => {
  it('says worse when a pattern on about half the runs before is on every run after, as a share of runs', () => {
    // 13 of 28 runs, then 18 of 18: read as Poisson rates p is 0.0254, over the 2.5% left, and it read no effect.
    const verdict = runsVerdictOf([13, 28], [18, 18]);

    expect(verdict).toMatchObject({ kind: 'worse', confidence: 'medium' });
    expect(verdict.pValue).toBeCloseTo(7.316655e-5, 10);
    expect(verdictOf([13, 28], [18, 18]).kind).toBe('no-effect');
    expect(runsVerdictOf([18, 18], [13, 28]).kind).toBe('helped');
  });

  it('takes Fisher’s exact tails, bounded where every run before or after showed it', () => {
    expect(runsVerdictOf([12, 200], [1, 200]).pValue).toBeCloseTo(
      0.001480166949589893,
      12,
    );
    expect(runsVerdictOf([2, 100], [0, 100]).pValue).toBeCloseTo(
      9900 / 39800,
      12,
    );
    // Before 5 of 5 and after 3 of 10: at least 3 of the 8 fall after, so 3 is the fewest it can be.
    expect(runsVerdictOf([5, 5], [3, 10])).toMatchObject({ kind: 'helped' });
  });

  it('falls back to Poisson rates when a window counted more than its runs', () => {
    expect(runsVerdictOf([29, 28], [18, 18])).toEqual(
      verdictOf([29, 28], [18, 18]),
    );
  });

  it('stays finite on large windows', () => {
    expect(runsVerdictOf([2_000, 60_000], [3_000, 60_000]).kind).toBe('worse');
  });
});

describe('the before/after verdict on a merged config change (B2)', () => {
  it('says it helped, at medium confidence, when the pattern came back significantly less often per run', () => {
    const verdict = verdictOf([12, 200], [1, 200]);

    expect(verdict).toMatchObject({ kind: 'helped', confidence: 'medium' });
    expect(verdict.pValue).toBeCloseTo(14 / 2 ** 13, 6);
  });

  it('compares rates per run, so more runs after the merge do not read as more recurrences', () => {
    expect(verdictOf([6, 100], [6, 400]).kind).toBe('helped');
    expect(verdictOf([6, 400], [6, 100]).kind).toBe('worse');
  });

  it('says no effect when the pattern came back at least as often, and worse when significantly more often', () => {
    expect(verdictOf([3, 100], [4, 100])).toMatchObject({
      kind: 'no-effect',
      confidence: 'medium',
    });
    expect(verdictOf([1, 100], [12, 100])).toMatchObject({
      kind: 'worse',
      confidence: 'medium',
    });
  });

  it('stays right on many recurrences, where the terms of the test would underflow', () => {
    expect(verdictOf([1, 10], [399, 90]).kind).toBe('worse');
    expect(verdictOf([399, 10], [1, 90]).kind).toBe('helped');
    expect(verdictOf([40, 100], [360, 900]).kind).toBe('no-effect');
  });

  it('says not exercised when no run at the station came after the change, whatever came before (DOP-51)', () => {
    expect(verdictOf([3, 364], [0, 0])).toMatchObject({
      kind: 'not-exercised',
      confidence: 'low',
      pValue: null,
      after: { count: 0, runs: 0 },
    });
    expect(verdictOf([0, 0], [0, 0]).kind).toBe('not-exercised');
  });

  it('is inconclusive when fewer recurrences are not enough to tell, or there is nothing to compare', () => {
    expect(verdictOf([2, 100], [0, 100])).toMatchObject({
      kind: 'inconclusive',
      confidence: 'low',
      pValue: 0.25,
    });
    expect(verdictOf([0, 100], [0, 100]).kind).toBe('inconclusive');
    expect(verdictOf([1, 100], [1, 100]).kind).toBe('inconclusive');
    expect(verdictOf([3, 0], [0, 100]).kind).toBe('inconclusive');
  });

  it('is unmeasured when the pattern has no count Spotlight can read back, and never above medium', () => {
    expect(changeVerdictOf(null, null, AT, 'recurrences')).toEqual({
      kind: 'unmeasured',
      confidence: 'low',
      before: null,
      after: null,
      pValue: null,
      at: AT,
    });

    for (const [before, after] of [
      [100, 0],
      [0, 100],
      [5, 5],
    ] as const) {
      expect(['low', 'medium']).toContain(
        verdictOf([before, 1_000], [after, 1_000]).confidence,
      );
    }
  });
});

describe('the harm watch on a change whose pattern Spotlight cannot count per run reads Insights’ outcome (DOP-16, DOP-44, R11-P3-35)', () => {
  const MEASURED = { runsBefore: 30, runsAfter: 10 };
  const RUNNING = { ended: false, ranAfter: true };
  const compared = (measure: string, worse: boolean, runsBefore = 30) => ({
    measure,
    worse,
    runsBefore,
    runsAfter: 10,
  });

  it('says worse when Insights measured the station worse on a harm measure, and names only those', () => {
    expect(
      harmVerdictOf(
        {
          kind: 'measured',
          measures: [
            compared('follow-ups-per-run', false),
            compared('sent-back-or-held-rate', true),
            compared('run-time', true),
          ],
        },
        AT,
        RUNNING,
      ),
    ).toEqual({
      kind: 'worse',
      confidence: 'medium',
      before: null,
      after: null,
      pValue: null,
      at: AT,
      counts: 'station-outcome',
      measured: { worseOn: ['sent-back-or-held-rate'], ...MEASURED },
    });
  });

  it('suggests no revert when only run time, cost or asking a person got worse, as they move with load and the work', () => {
    expect(
      harmVerdictOf(
        {
          kind: 'measured',
          measures: [
            compared('follow-ups-per-run', false),
            compared('sent-back-or-held-rate', false, 12),
            compared('cost-per-successful-run', true),
            compared('asked-a-person-rate', true),
            compared('run-time', true),
          ],
        },
        AT,
        RUNNING,
      ),
    ).toMatchObject({
      kind: 'inconclusive',
      counts: 'station-outcome',
      measured: { worseOn: [], runsBefore: 12, runsAfter: 10 },
    });
    const runTimeOnly = harmVerdictOf(
      { kind: 'measured', measures: [compared('run-time', true)] },
      AT,
      RUNNING,
    );

    expect(runTimeOnly).toMatchObject({ kind: 'inconclusive' });
    expect(runTimeOnly?.measured).toBeUndefined();
  });

  it('reads no worse as inconclusive, since no harm is no evidence the change helped', () => {
    expect(
      harmVerdictOf(
        {
          kind: 'measured',
          measures: [
            compared('follow-ups-per-run', false),
            compared('sent-back-or-held-rate', false),
          ],
        },
        AT,
        RUNNING,
      ),
    ).toMatchObject({
      kind: 'inconclusive',
      confidence: 'low',
      counts: 'station-outcome',
      measured: { worseOn: [], ...MEASURED },
    });
  });

  it('is inconclusive when Insights compared nothing, as another change replaced it', () => {
    expect(harmVerdictOf({ kind: 'uncompared' }, AT, RUNNING)).toMatchObject({
      kind: 'inconclusive',
      counts: 'station-outcome',
    });
  });

  it('waits until the watch ends, then is inconclusive when Insights still measures', () => {
    expect(harmVerdictOf({ kind: 'measuring' }, AT, RUNNING)).toBeNull();
    // It measures only once a run took the change, whatever Spotlight counted.
    expect(
      harmVerdictOf({ kind: 'measuring' }, AT, {
        ended: true,
        ranAfter: false,
      }),
    ).toMatchObject({ kind: 'inconclusive', counts: 'station-outcome' });
  });

  it('tells at the watch end whether a run came after a change Insights saw no run take', () => {
    expect(harmVerdictOf({ kind: 'unseen' }, AT, RUNNING)).toBeNull();
    expect(
      harmVerdictOf({ kind: 'unseen' }, AT, { ended: true, ranAfter: true }),
    ).toMatchObject({ kind: 'inconclusive', counts: 'station-outcome' });
    expect(
      harmVerdictOf({ kind: 'unseen' }, AT, { ended: true, ranAfter: false }),
    ).toMatchObject({ kind: 'not-exercised', counts: 'station-outcome' });
  });
});

describe('what an ended verdict found (DOP-51)', () => {
  const RUNNING = { ended: false, ranAfter: true };
  const measured = (worseOn: readonly string[]) =>
    harmVerdictOf(
      {
        kind: 'measured',
        measures: ['follow-ups-per-run', 'sent-back-or-held-rate'].map(
          (measure) => ({
            measure,
            worse: worseOn.includes(measure),
            runsBefore: 30,
            runsAfter: 10,
          }),
        ),
      },
      AT,
      RUNNING,
    );

  it('reads a harm watch as harm, no harm, inconclusive or not exercised', () => {
    expect(changeOutcomeOf(present(measured(['follow-ups-per-run'])))).toBe(
      'harm',
    );
    expect(changeOutcomeOf(present(measured([])))).toBe('no-harm');
    expect(
      changeOutcomeOf(
        present(harmVerdictOf({ kind: 'uncompared' }, AT, RUNNING)),
      ),
    ).toBe('inconclusive');
    expect(
      changeOutcomeOf(
        present(
          harmVerdictOf({ kind: 'unseen' }, AT, {
            ended: true,
            ranAfter: false,
          }),
        ),
      ),
    ).toBe('not-exercised');
  });

  it('still reads an older watch on the station’s corrected runs', () => {
    const older = (before: [number, number], after: [number, number]) => ({
      ...verdictOf(before, after),
      counts: 'station-corrections' as const,
    });

    expect(changeOutcomeOf(older([3, 700], [30, 700]))).toBe('harm');
    expect(changeOutcomeOf(older([0, 36], [0, 24]))).toBe('no-harm');
    expect(changeOutcomeOf(older([0, 0], [0, 24]))).toBe('inconclusive');
  });

  it('reads a verdict on the pattern as its kind', () => {
    expect(changeOutcomeOf(verdictOf([12, 200], [1, 200]))).toBe('helped');
    expect(changeOutcomeOf(verdictOf([3, 364], [0, 0]))).toBe('not-exercised');
    expect(
      changeOutcomeOf(changeVerdictOf(null, null, AT, 'recurrences')),
    ).toBe('unmeasured');
  });
});

describe('an early look at a merged config change while its window runs (DOP-23)', () => {
  const MERGED_AT = new Date(AT.getTime() - 3 * DAY_MS);
  const earlyOf = (
    before: [number, number],
    after: { count: number; settled: number; reaching?: number },
  ) =>
    earlyChangeVerdictOf(
      { count: before[0], runs: before[1] },
      {
        count: after.count,
        settledRuns: after.settled,
        reachingRuns: after.reaching ?? after.settled,
      },
      MERGED_AT,
      AT,
    );

  it('says helped as soon as a pattern on every run before is gone from enough runs after', () => {
    expect(earlyOf([16, 16], { count: 0, settled: 20 })).toEqual({
      kind: 'helped',
      confidence: 'medium',
      before: { count: 16, runs: 16 },
      after: { count: 0, runs: 20 },
      pValue: null,
      at: AT,
      afterDays: 3,
    });
  });

  it('waits on few runs after, or on a drop the runs cannot yet tell from noise', () => {
    expect(earlyOf([16, 16], { count: 0, settled: 19 })).toBeNull();
    expect(earlyOf([3, 10], { count: 0, settled: 30 })).toBeNull();
    expect(earlyOf([12, 200], { count: 1, settled: 200 })).toBeNull();
    expect(earlyOf([6, 100], { count: 4, settled: 100 })).toBeNull();
  });

  it('counts only runs old enough to have been corrected towards helped', () => {
    expect(
      earlyOf([16, 16], { count: 0, settled: 0, reaching: 40 }),
    ).toBeNull();
  });

  it('says worse as soon as the pattern clearly comes back more often per run, and never no effect', () => {
    expect(
      earlyOf([1, 100], { count: 30, settled: 40, reaching: 50 }),
    ).toMatchObject({
      kind: 'worse',
      confidence: 'medium',
      after: { count: 30, runs: 50 },
      afterDays: 3,
    });
    expect(earlyOf([1, 100], { count: 3, settled: 40 })).toBeNull();
    expect(earlyOf([5, 100], { count: 5, settled: 100 })).toBeNull();
    expect(earlyOf([5, 100], { count: 50, settled: 100 })?.kind).toBe('worse');
  });

  it('counts the runs a correction since the merge can come from towards worse', () => {
    expect(
      earlyOf([1, 100], { count: 30, settled: 40, reaching: 400 }),
    ).toBeNull();
  });

  it('bounds nothing for a pattern seen more often than there were runs, or with no runs before', () => {
    expect(earlyOf([20, 10], { count: 0, settled: 100 })).toBeNull();
    expect(earlyOf([0, 0], { count: 30, settled: 40 })).toBeNull();
    expect(earlyOf([1, 100], { count: 50, settled: 40 })).toBeNull();
  });

  it('reads a run as a day at least', () => {
    expect(
      earlyChangeVerdictOf(
        { count: 16, runs: 16 },
        { count: 0, settledRuns: 20, reachingRuns: 20 },
        new Date(AT.getTime() - 60 * 60 * 1000),
        AT,
      )?.afterDays,
    ).toBe(1);
  });

  it('errs at most 2.5% each way over all its looks when the change did nothing', () => {
    // Mulberry32, seeded, so that the test reads the same runs every time.
    let seed = 7;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const tries = 600;

    for (const rate of [0.05, 0.3]) {
      const wrong = { helped: 0, worse: 0 };

      for (let each = 0; each < tries; each += 1) {
        let before = 0;

        for (let run = 0; run < 100; run += 1) {
          before += random() < rate ? 1 : 0;
        }

        let after = 0;

        for (let run = 1; run <= 400; run += 1) {
          after += random() < rate ? 1 : 0;

          const verdict =
            run % 10 === 0
              ? earlyOf([before, 100], { count: after, settled: run })
              : null;

          if (verdict?.kind === 'helped' || verdict?.kind === 'worse') {
            wrong[verdict.kind] += 1;
            break;
          }
        }
      }

      expect(wrong.helped / tries).toBeLessThanOrEqual(0.025);
      expect(wrong.worse / tries).toBeLessThanOrEqual(0.025);
    }
  }, 30_000);
  it('says worse no more than 1.25% of the time on rare patterns and small samples after when the change did nothing', () => {
    let seed = 11;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const tries = 300;

    for (const rate of [0.02, 0.1]) {
      for (const runsBefore of [50, 1_000]) {
        let worse = 0;

        for (let each = 0; each < tries; each += 1) {
          let before = 0;

          for (let run = 0; run < runsBefore; run += 1) {
            before += random() < rate ? 1 : 0;
          }

          let after = 0;

          for (let run = 1; run <= 60; run += 1) {
            after += random() < rate ? 1 : 0;

            if (
              run >= 20 &&
              earlyOf([before, runsBefore], { count: after, settled: run })
                ?.kind === 'worse'
            ) {
              worse += 1;
              break;
            }
          }
        }

        expect(worse / tries).toBeLessThanOrEqual(0.0125);
      }
    }
  }, 30_000);
});

describe('the look at the window end (DOP-23)', () => {
  it('keeps half the error rate for itself, as the early looks spent the rest', () => {
    // One-sided p of 0.031: significant at 5%, not at the 2.5% left at the window end.
    expect(verdictOf([5, 100], [0, 100])).toMatchObject({
      kind: 'inconclusive',
      pValue: 0.03125,
    });
    expect(verdictOf([6, 100], [0, 100]).kind).toBe('helped');
  });
});
