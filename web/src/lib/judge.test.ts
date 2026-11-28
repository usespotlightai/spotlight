import { describe, expect, it } from 'vitest';

import { formatPassThreshold } from '@/lib/judge';

describe('formatPassThreshold', () => {
  it('asks for every claim where the threshold is the whole list', () => {
    expect(formatPassThreshold(1)).toBe('The question and every claim are met');
  });

  it('asks for a share of the claims below the whole list', () => {
    expect(formatPassThreshold(0.8)).toBe(
      'The question and at least 80% of claims are met',
    );
  });
});
