import { describe, expect, it } from 'vitest';

import { formatPassThreshold } from '@/lib/judge';

describe('formatPassThreshold', () => {
  it('asks for every claim where the threshold is the whole list', () => {
    expect(formatPassThreshold(1)).toBe(
      'The answer meets the question requirements and all claims',
    );
  });

  it('asks for a share of the claims below the whole list', () => {
    expect(formatPassThreshold(0.8)).toBe(
      'The answer meets the question requirements and at least 80% of the claims',
    );
  });
});
