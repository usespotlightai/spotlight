import { describe, expect, it } from 'vitest';

import {
  dismissedToolFilter,
  formatLatency,
  formatTrendRule,
  usedNothing,
} from '@/lib/insights-tools';
import { partial } from '@/test/partial';

describe('the Tools tab’s view model', () => {
  it('says the trend rule with the numbers the summary used', () => {
    expect(
      formatTrendRule({ recentWeeks: 3, minRuns: 8, shiftPoints: 15 }),
    ).toBe(
      'A rising or falling trend means usage changed by at least 15 percentage points over the last 3 weeks compared with earlier weeks. Each period needs at least 8 runs.',
    );
  });

  it('drills into a dismissed tool on its own server, or on none', () => {
    expect(
      dismissedToolFilter({
        tool: 'create_issue',
        server: 'linear',
        dismissed: 2,
      }),
    ).toEqual({ dismissedTool: 'create_issue', dismissedServer: 'linear' });
    expect(
      dismissedToolFilter({
        tool: 'claude-code execute',
        server: null,
        dismissed: 1,
      }),
    ).toEqual({
      dismissedTool: 'claude-code execute',
      dismissedServer: 'none',
    });
  });

  it('shows latency as a duration, and a dash where nothing was timed', () => {
    expect(formatLatency(420)).toBe('420ms');
    expect(formatLatency(null)).toBe('–');
  });

  it('calls a period that used no skill, server or approval empty', () => {
    const none = partial<Parameters<typeof usedNothing>[0]>({
      skills: [],
      servers: [],
      dismissals: [],
      unused: [],
    });

    expect(usedNothing(none)).toBe(true);
    expect(usedNothing({ ...none, unused: ['grafana'] })).toBe(false);
  });
});
