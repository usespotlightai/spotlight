import { describe, expect, it } from 'vitest';

import { pricedRunsNote, usageRows, usageTitle } from '@/lib/run-usage';
import { usageChange, usageOf } from '@/mocks/world/replay-usage';

const LIVE = { cost: 0.89, tokens: 1_960_000, ms: 381_000 };

describe('usageRows', () => {
  it('sets the candidate beside live with the change the server reports', () => {
    const candidate = { cost: 0.42, tokens: 920_000, ms: 259_000 };

    expect(
      usageRows(
        usageOf(5, candidate),
        usageOf(5, LIVE),
        usageChange(usageOf(5, candidate), usageOf(5, LIVE)),
      ),
    ).toEqual([
      { label: 'Cost', candidate: '$0.42', live: '$0.89', change: '−$0.47' },
      { label: 'Harness tokens', candidate: '920k', live: '2M', change: '−1M' },
      {
        label: 'Wall time',
        candidate: '4m 19s',
        live: '6m 21s',
        change: '−2m 2s',
      },
    ]);
  });

  it('shows what tools spent on models only where some run spent it', () => {
    const live = { ...LIVE, tools: 0.03 };
    const candidate = { ...LIVE, tools: 0.06, cost: 0.92 };

    expect(
      usageRows(
        usageOf(5, candidate),
        usageOf(5, live),
        usageChange(usageOf(5, candidate), usageOf(5, live)),
      )[1],
    ).toEqual({
      label: 'Tool models',
      candidate: '$0.06',
      live: '$0.03',
      change: '+$0.03',
    });
  });

  it('shows no cost change where the server gives none, as a side has runs with no known price', () => {
    const candidate = { ...LIVE, pricedRuns: 4 };

    expect(
      usageRows(
        usageOf(5, candidate),
        usageOf(5, LIVE),
        usageChange(usageOf(5, candidate), usageOf(5, LIVE)),
      )[0],
    ).toEqual({
      label: 'Cost',
      candidate: '$0.89',
      live: '$0.89',
      change: '–',
    });
  });

  it('leaves unknown what a side did not report, and says when nothing changed', () => {
    expect(
      usageRows(
        usageOf(5, LIVE),
        null,
        usageChange(usageOf(5, LIVE), usageOf(5, LIVE)),
      ).map(({ live, change }) => [live, change]),
    ).toEqual([
      ['–', 'Same'],
      ['–', 'Same'],
      ['–', 'Same'],
    ]);
  });
});

describe('usageTitle', () => {
  it('names how many compared runs the means cover', () => {
    expect(usageTitle(usageOf(1, LIVE))).toBe('Mean of 1 compared run');
    expect(usageTitle(usageOf(18, LIVE))).toBe('Mean of 18 compared runs');
  });
});

describe('pricedRunsNote', () => {
  it('says nothing where every run of both sides has a known price', () => {
    expect(pricedRunsNote(usageOf(18, LIVE), usageOf(5, LIVE))).toBeNull();
    expect(pricedRunsNote(usageOf(18, LIVE), null)).toBeNull();
  });

  it('gives both sides’ priced runs, and why the cost shows no change, where some run has no known price', () => {
    expect(
      pricedRunsNote(
        usageOf(18, { ...LIVE, pricedRuns: 16 }),
        usageOf(1, LIVE),
      ),
    ).toBe(
      'Known prices: 16 of 18 candidate runs, 1 of 1 live run. Calculating the cost change requires a price for every run.',
    );
    expect(
      pricedRunsNote(usageOf(2, LIVE), usageOf(5, { ...LIVE, pricedRuns: 0 })),
    ).toBe(
      'Known prices: 2 of 2 candidate runs, 0 of 5 live runs. Calculating the cost change requires a price for every run.',
    );
  });

  it('gives only the candidate’s priced runs where live has no usage', () => {
    expect(pricedRunsNote(usageOf(2, { ...LIVE, pricedRuns: 0 }), null)).toBe(
      'Known price: 0 of 2 candidate runs.',
    );
  });
});
