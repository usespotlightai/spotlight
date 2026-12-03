import {
  halfWidthOf,
  smoothed,
} from '@shared-kernel/domain/services/confidence-sequence';
import { describe, expect, it } from 'vitest';

describe('an always-valid confidence sequence', () => {
  it('narrows as terms come in, and bounds nothing before the first', () => {
    expect(halfWidthOf(0.25, 100, 0.05)).toBeGreaterThan(
      halfWidthOf(0.25, 1_000, 0.05),
    );
    expect(halfWidthOf(0.25, 0, 0.05)).toBe(Number.POSITIVE_INFINITY);
  });

  it('is wider at a smaller error rate', () => {
    expect(halfWidthOf(0.25, 100, 0.025)).toBeGreaterThan(
      halfWidthOf(0.25, 100, 0.05),
    );
  });

  it('smooths a rate that saw no event or only events away from 0 and 1', () => {
    expect(smoothed(0, 10)).toBeCloseTo(1 / 12);
    expect(smoothed(10, 10)).toBeCloseTo(11 / 12);
  });
});
