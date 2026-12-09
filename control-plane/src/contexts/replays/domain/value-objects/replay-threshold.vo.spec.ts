import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { describe, expect, it } from 'vitest';

const thresholdOf = (maxRegressions: number | null) =>
  ReplayThreshold.of({
    maxRegressions,
    ceiling: 10,
    currency: 'USD',
    minGain: 0.05,
  });

const NOISE = { discordance: 0.2, repeats: { candidate: 2, seed: 2 } };

describe('ReplayThreshold', () => {
  it('keeps a written limit exactly, whatever the noise (R11-F16)', () => {
    expect(thresholdOf(0).limitOn(16, NOISE)).toEqual({
      kind: 'written',
      max: 0,
    });
    expect(thresholdOf(3).limitOn(60, null)).toEqual({
      kind: 'written',
      max: 3,
    });
  });

  it('sizes an unwritten limit to the noise on the tasks compared, and applies none without a reading (R11-F16)', () => {
    const unwritten = thresholdOf(null);
    const few = unwritten.limitOn(16, NOISE);
    const many = unwritten.limitOn(80, NOISE);

    expect(unwritten.sizedToNoise).toBe(true);
    expect(few).toMatchObject({ kind: 'noise', tasks: 16, discordance: 0.2 });
    expect(few?.max).toBeGreaterThanOrEqual(1);
    expect(many?.max).toBeGreaterThan(few?.max ?? 0);
    expect(unwritten.limitOn(16, null)).toBeNull();
  });

  it('holds regressions to the limit it is put under, and to none when lifted', () => {
    const unwritten = thresholdOf(null);

    expect(unwritten.under({ kind: 'written', max: 1 }).allows(2)).toBe(false);
    expect(unwritten.under({ kind: 'written', max: 1 }).allows(1)).toBe(true);
    expect(unwritten.under(null).allows(99)).toBe(true);
    expect(thresholdOf(0).allows(1)).toBe(false);
  });

  it('refuses a limit that is not a whole number from 0', () => {
    expect(() => thresholdOf(-1)).toThrow(/whole number from 0/);
    expect(() => thresholdOf(1.5)).toThrow(/whole number from 0/);
  });
});
