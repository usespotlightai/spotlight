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
    expect(thresholdOf(0).sizedOn(16, NOISE).limit).toEqual({
      kind: 'written',
      max: 0,
    });
    expect(thresholdOf(3).sizedOn(60, null).limit).toEqual({
      kind: 'written',
      max: 3,
    });
    expect(thresholdOf(0).needsSizing).toBe(false);
  });

  it('sizes an unwritten limit to the noise on the tasks compared, and applies none without a reading (R11-F16)', () => {
    const unwritten = thresholdOf(null);
    const few = unwritten.sizedOn(16, NOISE);
    const many = unwritten.sizedOn(60, NOISE);

    expect(unwritten.needsSizing).toBe(true);
    expect(few.needsSizing).toBe(false);
    expect(few.limit).toEqual({
      kind: 'noise',
      max: 2,
      tasks: 16,
      discordance: 0.2,
    });
    expect(many.maxRegressions).toBe(4);
    expect(few.sizedOn(60, NOISE)).toBe(few);
    expect(unwritten.sizedOn(16, null).limit).toBeNull();
    expect(unwritten.sizedOn(16, null).allows(99)).toBe(true);
  });

  it('holds regressions to the limit it was sized to', () => {
    const sized = thresholdOf(null).sizedOn(16, NOISE);

    expect(sized.allows(2)).toBe(true);
    expect(sized.allows(3)).toBe(false);
    expect(thresholdOf(0).allows(1)).toBe(false);
  });

  it('judges nothing before an unwritten limit is sized', () => {
    const unwritten = thresholdOf(null);

    expect(unwritten.maxRegressions).toBeNull();
    expect(() => unwritten.allows(0)).toThrow(/sized to the noise first/);
    expect(() => unwritten.limit).toThrow(/sized to the noise first/);
  });

  it('refuses a limit that is not a whole number from 0', () => {
    expect(() => thresholdOf(-1)).toThrow(/whole number from 0/);
    expect(() => thresholdOf(1.5)).toThrow(/whole number from 0/);
  });
});
