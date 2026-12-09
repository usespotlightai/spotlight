import { HarnessFailures } from '@runs/infrastructure/harnesses/harness-failures';
import { describe, expect, it } from 'vitest';

describe('HarnessFailures', () => {
  it('tells a harness that exited at its provider’s usage limit from one whose agent failed (R10-36)', () => {
    const failures = new HarnessFailures();

    expect(
      failures.showsAUsageLimit(
        "Internal error: You've hit your 5-hour limit · resets 2:50am (UTC)",
      ),
    ).toBe(true);
    expect(
      failures.showsAUsageLimit('Claude AI usage limit reached|1796814000'),
    ).toBe(true);
    expect(
      failures.showsAUsageLimit('Error: 429 {"type":"rate_limit_error"}'),
    ).toBe(true);
    expect(failures.showsAUsageLimit('Internal error: ENOSPC')).toBe(false);
    expect(
      failures.showsAUsageLimit('The test suite went over its time limit'),
    ).toBe(false);
  });
});
