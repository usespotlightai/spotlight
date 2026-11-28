import {
  type CostCounts,
  costBreakdownFrom,
} from '@insights/domain/services/cost-breakdown';
import { describe, expect, it } from 'vitest';

const COUNTS: CostCounts = {
  spend: { amount: 2, currency: 'USD' },
  meteredSpend: { amount: 0.5, currency: 'USD' },
  unpriced: 0,
  mixedCurrencies: false,
  shares: [],
  links: [],
  cache: null,
  cacheByStation: [],
};

describe('costBreakdownFrom', () => {
  it('shows what tools spent on models as part of the period’s spend', () => {
    expect(costBreakdownFrom(COUNTS)).toMatchObject({
      spend: { amount: 2, currency: 'USD' },
      meteredSpend: { amount: 0.5, currency: 'USD' },
    });
  });

  it('shows no tool spend where the period has no spend to hold it', () => {
    expect(
      costBreakdownFrom({ ...COUNTS, spend: null, mixedCurrencies: true })
        .meteredSpend,
    ).toBeNull();
  });

  it('keeps what tools spent on models out of the harness and model slices, as its own slice', () => {
    const first = { run: 1, offset: 0 };
    const breakdown = costBreakdownFrom({
      ...COUNTS,
      shares: [
        { part: 'harness', key: 'claude-code', amount: 1.5, runs: 3, first },
        { part: 'model', key: null, amount: 1.5, runs: 3, first },
        {
          part: 'tool-models',
          key: null,
          amount: 0.5,
          runs: 2,
          first: { run: 1, offset: 1 },
        },
        {
          part: 'station',
          key: 'station_1',
          amount: 2,
          runs: 3,
          first: { run: 1, offset: 1 },
        },
      ],
      links: [
        {
          source: { kind: 'model', key: null },
          target: { kind: 'station', key: 'station_1' },
          amount: 1.5,
          first,
        },
        {
          source: { kind: 'tool-models', key: null },
          target: { kind: 'station', key: 'station_1' },
          amount: 0.5,
          first: { run: 1, offset: 1 },
        },
      ],
    });

    expect(breakdown.byModel).toEqual([
      { key: null, toolModels: false, amount: 1.5, share: 0.75, runs: 3 },
      { key: null, toolModels: true, amount: 0.5, share: 0.25, runs: 2 },
    ]);
    expect(breakdown.byHarness.map((each) => each.share)).toEqual([0.75, 0.25]);
    expect(breakdown.byStation).toEqual([
      { key: 'station_1', toolModels: false, amount: 2, share: 1, runs: 3 },
    ]);
    expect(breakdown.nodes.map((each) => each.id)).toEqual([
      'model:',
      'tool-models:',
      'station:station_1',
    ]);
    expect(breakdown.links).toContainEqual({
      source: 'tool-models:',
      target: 'station:station_1',
      amount: 0.5,
    });
  });
});
