import { describe, expect, it } from 'vitest';

import { countsAsFailed } from '@/mocks/world/insights-history';

describe('countsAsFailed', () => {
  it.each([
    ['failed', 'exited', true],
    ['exhausted', 'timed-out', true],
    ['cancelled', 'timed-out', true],
    ['exhausted', 'runner-lost', false],
    ['superseded', 'timed-out', false],
  ] as const)(
    'a run that ended %s with failure %s counts as failed: %s',
    (ending, failure, counted) => {
      expect(countsAsFailed({ ending, failure })).toBe(counted);
    },
  );
});
