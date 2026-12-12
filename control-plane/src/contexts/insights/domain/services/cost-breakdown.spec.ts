import {
  type CostCounts,
  costBreakdownFrom,
  purposeSlicesFrom,
} from '@insights/domain/services/cost-breakdown';
import { describe, expect, it } from 'vitest';

const COUNTS: CostCounts = {
  spend: { amount: 3, currency: 'USD' },
  meteredSpend: { amount: 0.5, currency: 'USD' },
  unpriced: 0,
  mixedCurrencies: false,
  sources: [
    { source: 'work.task', amount: 2, runs: 4 },
    { source: 'work.chat', amount: 1, runs: 2 },
  ],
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
  it('shows what tools spent on models as part of the period’s spend', () => {
    expect(costBreakdownFrom(COUNTS)).toMatchObject({
      spend: { amount: 3, currency: 'USD' },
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
      spend: { amount: 2, currency: 'USD' },
      sources: [{ source: 'work.task', amount: 2, runs: 3 }],
      shares: [
        {
          part: 'harness',
          key: 'claude-code',
          amount: 1.5,
          runs: 3,
          stationRuns: 3,
          first,
        },
        {
          part: 'model',
          key: null,
          amount: 1.5,
          runs: 3,
          stationRuns: 3,
          first,
        },
        {
          part: 'tool-models',
          key: null,
          amount: 0.5,
          runs: 2,
          stationRuns: 2,
          first: { run: 1, offset: 1 },
        },
        {
          part: 'station',
          key: 'station_1',
          amount: 2,
          runs: 3,
          stationRuns: 3,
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
      {
        kind: 'model',
        key: null,
        amount: 1.5,
        share: 0.75,
        runs: 3,
        traced: true,
      },
      {
        kind: 'tool-models',
        key: null,
        amount: 0.5,
        share: 0.25,
        runs: 2,
        traced: true,
      },
    ]);
    expect(breakdown.byHarness.map((each) => each.share)).toEqual([0.75, 0.25]);
    expect(breakdown.byStation).toEqual([
      {
        kind: 'station',
        key: 'station_1',
        amount: 2,
        share: 1,
        runs: 3,
        traced: true,
      },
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

  it('counts every run the team paid for in the spend, and splits the runs’ slices against the stations’ and Agent chats’ part', () => {
    const cost = costBreakdownFrom({
      ...COUNTS,
      spend: { amount: 6, currency: 'USD' },
      sources: [
        ...COUNTS.sources,
        { source: 'assist.change-review.change-stack', amount: 2, runs: 20 },
        { source: 'replays.replay', amount: 0.5, runs: 3 },
        { source: 'assist.insights.judge', amount: 0.5, runs: 5 },
      ],
    });

    expect(cost.spend).toEqual({ amount: 6, currency: 'USD' });
    expect(cost.runSpend).toEqual({ amount: 3, currency: 'USD' });
    expect(cost.byPurpose).toEqual([
      { purpose: 'task-runs', amount: 2, share: 2 / 6, runs: 4 },
      { purpose: 'change-review', amount: 2, share: 2 / 6, runs: 20 },
      { purpose: 'agent-chats', amount: 1, share: 1 / 6, runs: 2 },
      { purpose: 'judging', amount: 0.5, share: 0.5 / 6, runs: 5 },
      { purpose: 'replays', amount: 0.5, share: 0.5 / 6, runs: 3 },
    ]);
    expect(cost.byStation.map((each) => each.share)).toEqual([2 / 3, 1 / 3]);
  });
});

describe('purposeSlicesFrom', () => {
  it('adds the sources of one purpose together', () => {
    expect(
      purposeSlicesFrom({ amount: 4, currency: 'USD' }, [
        { source: 'assist.replays.change-judge', amount: 1, runs: 2 },
        { source: 'assist.insights.judge', amount: 1, runs: 3 },
        { source: 'assist.maintenance.group-corrections', amount: 1, runs: 1 },
        { source: 'deployment.probe', amount: 1, runs: 1 },
      ]),
    ).toEqual([
      { purpose: 'judging', amount: 2, share: 0.5, runs: 5 },
      { purpose: 'maintenance', amount: 1, share: 0.25, runs: 1 },
      { purpose: 'other', amount: 1, share: 0.25, runs: 1 },
    ]);
  });

  it('shows nothing where the period has no spend', () => {
    expect(
      purposeSlicesFrom(null, [{ source: 'work.task', amount: 1, runs: 1 }]),
    ).toEqual([]);
  });
});
