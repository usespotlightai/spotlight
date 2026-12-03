import { canaryCutShortBy } from '@replays/domain/services/canary-cut-short';
import { describe, expect, it } from 'vitest';

const RUNNING = {
  pullRequest: 'opened',
  canaryOn: true,
  liveUnchanged: true,
} as const;

describe('what cuts a canary short', () => {
  it('lets it run while its pull request is open, its line’s canary on and its live config unchanged', () => {
    expect(canaryCutShortBy(RUNNING)).toBeNull();
  });

  it('ends it when its pull request merged or closed, first of all', () => {
    expect(
      canaryCutShortBy({ ...RUNNING, pullRequest: 'merged', canaryOn: false }),
    ).toBe('pull-request-merged');
    expect(canaryCutShortBy({ ...RUNNING, pullRequest: 'closing' })).toBe(
      'pull-request-closed',
    );
    expect(canaryCutShortBy({ ...RUNNING, pullRequest: null })).toBe(
      'pull-request-closed',
    );
  });

  it('ends it when the line’s canary is off, or the live config moved on', () => {
    expect(canaryCutShortBy({ ...RUNNING, canaryOn: false })).toBe(
      'canary-off',
    );
    expect(canaryCutShortBy({ ...RUNNING, liveUnchanged: false })).toBe(
      'live-changed',
    );
  });
});
