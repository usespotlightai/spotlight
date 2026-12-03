import {
  changeVerdictOf,
  stationHarmOf,
} from '@maintenance/domain/services/config-change-verdict';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-01T10:00:00.000Z');

const verdictOf = (before: [number, number], after: [number, number]) =>
  changeVerdictOf(
    { count: before[0], runs: before[1] },
    { count: after[0], runs: after[1] },
    AT,
  );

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
    expect(changeVerdictOf(null, null, AT)).toEqual({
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

describe('the station’s corrections after an unused skill’s removal merged without a canary (DOP-16)', () => {
  const harmOf = (before: [number, number], after: [number, number]) =>
    stationHarmOf(
      { count: before[0], runs: before[1] },
      { count: after[0], runs: after[1] },
      AT,
    );

  it('says worse when the station’s runs were corrected significantly more often after it', () => {
    expect(harmOf([3, 700], [30, 700])).toMatchObject({
      kind: 'worse',
      confidence: 'medium',
      counts: 'station-corrections',
    });
  });

  it('reads anything short of worse as inconclusive, since fewer corrections are no evidence the removal helped', () => {
    for (const after of [1, 3, 5]) {
      expect(harmOf([3, 700], [after, 700])).toMatchObject({
        kind: 'inconclusive',
        confidence: 'low',
        pValue: null,
        counts: 'station-corrections',
      });
    }
    expect(harmOf([30, 700], [1, 700]).kind).toBe('inconclusive');
  });
});
