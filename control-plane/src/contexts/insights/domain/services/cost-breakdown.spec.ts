import {
  type CostCounts,
  costBreakdownFrom,
} from '@insights/domain/services/cost-breakdown';
import { describe, expect, it } from 'vitest';

const COUNTS: CostCounts = {
  spend: { amount: 3, currency: 'USD' },
  unpriced: 0,
  mixedCurrencies: false,
  shares: [
    {
      part: 'station',
      key: 'station_1',
      amount: 2,
      runs: 4,
      stationRuns: 4,
      first: { run: 1, offset: 1 },
    },
    {
      part: 'station',
      key: null,
      amount: 1,
      runs: 2,
      stationRuns: 0,
      first: { run: 2, offset: 1 },
    },
    {
      part: 'model',
      key: 'opus',
      amount: 1,
      runs: 2,
      stationRuns: 0,
      first: { run: 2, offset: 0 },
    },
    {
      part: 'model',
      key: 'sonnet',
      amount: 2,
      runs: 5,
      stationRuns: 4,
      first: { run: 1, offset: 0 },
    },
  ],
  links: [
    {
      source: { kind: 'model', key: 'opus' },
      target: { kind: 'station', key: null },
      amount: 1,
      first: { run: 2, offset: 0 },
    },
  ],
  cache: null,
  cacheByStation: [],
};

describe('costBreakdownFrom', () => {
  it('names the Agent chats as a kind of their own, apart from the stations', () => {
    const cost = costBreakdownFrom(COUNTS);

    expect(cost.byStation.map(({ kind, key }) => ({ kind, key }))).toEqual([
      { kind: 'station', key: 'station_1' },
      { kind: 'agent-chats', key: null },
    ]);
    expect(cost.nodes).toContainEqual({
      id: 'agent-chats:',
      kind: 'agent-chats',
      key: null,
    });
    expect(cost.links).toEqual([
      { source: 'model:opus', target: 'agent-chats:', amount: 1 },
    ]);
  });

  it('traces a slice only when Traces lists some of its runs, so one made only of Agent chat runs is not traced', () => {
    const cost = costBreakdownFrom(COUNTS);

    expect(cost.byStation.map(({ key, traced }) => ({ key, traced }))).toEqual([
      { key: 'station_1', traced: true },
      { key: null, traced: false },
    ]);
    expect(cost.byModel.map(({ key, traced }) => ({ key, traced }))).toEqual([
      { key: 'sonnet', traced: true },
      { key: 'opus', traced: false },
    ]);
  });
});
