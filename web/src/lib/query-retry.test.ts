import { describe, expect, it } from 'vitest';

import { queryRetryDelay, retryQuery } from '@/lib/query-retry';

const failed = (status: number | null) => ({
  sentRequest: { method: 'GET', path: '/api/workspaces', status },
});

describe('retryQuery', () => {
  it.each([502, 503, 504, null])(
    'tries 4 more times while the server can’t be reached (%s), as during a deploy',
    (status) => {
      expect(retryQuery(3, failed(status))).toBe(true);
      expect(retryQuery(4, failed(status))).toBe(false);
    },
  );

  it('retries a 500 once', () => {
    expect(retryQuery(0, failed(500))).toBe(true);
    expect(retryQuery(1, failed(500))).toBe(false);
  });

  it('retries a failure without a request once', () => {
    expect(retryQuery(1, new Error('render failed'))).toBe(false);
  });
});

describe('queryRetryDelay', () => {
  it('waits longer each time, but never more than 4 s', () => {
    expect([0, 1, 2, 3, 4].map(queryRetryDelay)).toEqual([
      1000, 2000, 4000, 4000, 4000,
    ]);
  });

  it('gives up on an unreachable server within about 11 s (QA R6-32)', () => {
    const waited = [0, 1, 2, 3].map(queryRetryDelay).reduce((a, b) => a + b);

    expect(waited).toBe(11_000);
  });
});
