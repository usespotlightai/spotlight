import { describe, expect, it } from 'vitest';

import { redacted, type SemiLiveReport, summaryOf } from './report';

const SECRET = 'sk-ant-oat01-not-a-real-token';

const report: SemiLiveReport = {
  startedAt: '2026-12-12T00:00:00.000Z',
  endedAt: '2026-12-12T00:01:00.000Z',
  capUsd: 5,
  spentUsd: 1,
  aborted: null,
  judge: {
    agreement: [
      {
        side: 'accepted',
        judged: 2,
        passing: 2,
        rate: 1,
        bar: 0.7,
        meetsBar: true,
        unjudged: 0,
        selfReferenced: 2,
        enough: true,
      },
    ],
    runs: [],
    sessions: [],
  },
  proposals: [],
  charges: [{ what: `a session that quoted ${SECRET}`, usd: 1, budgetUsd: 1 }],
};

describe('a semi-live report', () => {
  it('holds no secret, wherever a session put it', () => {
    expect(JSON.stringify(redacted(report, [SECRET]))).not.toContain(SECRET);
  });

  it('says how many accepted runs were judged against their own change', () => {
    expect(summaryOf(report)).toContain('2 judged against their own change');
  });
});
