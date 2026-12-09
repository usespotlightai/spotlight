import { ReplayCheckPolicy } from '@lines/domain/value-objects/replay-check-policy.vo';
import { describe, expect, it } from 'vitest';

describe('ReplayCheckPolicy', () => {
  it('leaves the ceiling for Spotlight to size when the line leaves it out', () => {
    const sized = ReplayCheckPolicy.withDefaults({});

    expect(sized.ceilingWritten).toBe(false);
    expect(sized.ceiling).toBe(10);
  });

  it('keeps a written ceiling, and one a row stored before it was sized', () => {
    expect(ReplayCheckPolicy.withDefaults({ ceiling: 21 }).ceilingWritten).toBe(
      true,
    );
    expect(
      ReplayCheckPolicy.of({
        maxRegressions: 0,
        ceiling: 10,
        currency: 'USD',
        minGain: 0.05,
      }).ceilingWritten,
    ).toBe(true);
  });
});
