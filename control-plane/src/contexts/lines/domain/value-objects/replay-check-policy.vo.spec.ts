import { ReplayCheckPolicy } from '@lines/domain/value-objects/replay-check-policy.vo';
import { describe, expect, it } from 'vitest';

describe('ReplayCheckPolicy', () => {
  it('leaves the ceiling for Spotlight to size when the line leaves it out', () => {
    const sized = ReplayCheckPolicy.withDefaults({});

    expect(sized.ceilingSized).toBe(true);
    expect(sized.writtenCeiling).toBeNull();
    expect(sized.ceiling).toBe(10);
  });

  it('keeps a written ceiling, and one a row stored before it was sized', () => {
    expect(ReplayCheckPolicy.withDefaults({ ceiling: 21 }).writtenCeiling).toBe(
      21,
    );
    expect(
      ReplayCheckPolicy.of({
        maxRegressions: 0,
        ceiling: 10,
        currency: 'USD',
        minGain: 0.05,
      }).writtenCeiling,
    ).toBe(10);
  });
});
