// How a period's spend splits.
//
//   tasks 6, chats 3, reviews 1  // → 6, 3 and 1 of 10; the stations and chats split 9
import {
  type CostShareCount,
  costBreakdownFrom,
} from '@insights/domain/services/cost-breakdown';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const SOURCES = {
  tasks: { source: 'work.task', amount: 6, runs: 3, purpose: 'task-runs' },
  chats: { source: 'work.chat', amount: 3, runs: 2, purpose: 'agent-chats' },
  review: {
    source: 'change-review.review',
    amount: 1,
    runs: 1,
    purpose: 'change-review',
  },
  'review assist': {
    source: 'assist.change-review.group',
    amount: 2,
    runs: 1,
    purpose: 'change-review',
  },
  judge: {
    source: 'assist.insights.judge',
    amount: 4,
    runs: 1,
    purpose: 'judging',
  },
} as const;

type Name = keyof typeof SOURCES;

const NAMES = [
  'tasks',
  'chats',
  'review',
  'review assist',
  'judge',
] as const satisfies readonly Name[];

const PURPOSES = [
  'task-runs',
  'agent-chats',
  'change-review',
  'judging',
] as const;

const shareOf = (name: 'tasks' | 'chats', order: number): CostShareCount => ({
  part: 'station',
  key: name === 'tasks' ? 'station_1' : null,
  amount: SOURCES[name].amount,
  runs: SOURCES[name].runs,
  stationRuns: name === 'tasks' ? SOURCES[name].runs : 0,
  first: { run: order, offset: 0 },
});

oracleProperty({
  id: 'insights-cost-breakdowns',
  law: {
    statement:
      'The purposes add up to the whole spend, each once, the largest first. The station slices split only what the runs of stations and Agent chats cost, with the chats as a kind of their own. Without a total, such as in two currencies, nothing is split.',
    authority:
      "cost-breakdown.spec.ts: 'counts every run the team paid for in the spend, and splits the runs’ slices against the stations’ and Agent chats’ part', 'adds the sources of one purpose together', 'names the Agent chats as a kind of their own, apart from the stations', 'traces a slice only when Traces lists some of its runs', and 'shows nothing where the period has no spend'.",
    limits:
      'Not the harness and model slices, the flow between them, or the cache.',
  },
  owns: [
    'src/contexts/insights/domain/services/cost-breakdown.ts#purposeSlicesFrom',
    'src/contexts/insights/domain/services/cost-breakdown.ts#runSpendOf',
    'src/contexts/insights/domain/services/cost-breakdown.ts#costBreakdownFrom',
    'src/contexts/insights/domain/value-objects/spend-purpose.ts#spendPurposeOf',
  ],
  histories: orders(NAMES).flatMap((names) =>
    [true, false].map((priced) => ({ names, priced })),
  ),
  label: ({ names, priced }) =>
    `${names.join(', ') || 'nothing'}${priced ? '' : ', in two currencies'}`,
  resolve: (history) => history,
  model: ({ names, priced }) => {
    const amountOf = (purpose: (typeof PURPOSES)[number]) =>
      names
        .filter((each) => SOURCES[each].purpose === purpose)
        .reduce((sum, each) => sum + SOURCES[each].amount, 0);
    const total = PURPOSES.reduce((sum, each) => sum + amountOf(each), 0);
    const byRuns = amountOf('task-runs') + amountOf('agent-chats');

    return {
      purposes: priced
        ? PURPOSES.filter((each) => amountOf(each) > 0)
            .map((each) => ({
              purpose: each,
              amount: amountOf(each),
              share: amountOf(each) / total,
            }))
            .sort((one, other) => other.amount - one.amount)
        : [],
      runSpend: priced ? byRuns : null,
      stations: priced
        ? (['tasks', 'chats'] as const)
            .filter((each) => names.includes(each))
            .map((each) => ({
              kind: each === 'tasks' ? 'station' : 'agent-chats',
              share: SOURCES[each].amount / byRuns,
              traced: each === 'tasks',
            }))
        : [],
    };
  },
  driver: noting(({ names, priced }, observe) => {
    const sources = names.map((each) => SOURCES[each]);
    const total = sources.reduce((sum, each) => sum + each.amount, 0);
    const split = costBreakdownFrom({
      spend: priced ? { amount: total, currency: 'USD' } : null,
      meteredSpend: null,
      unpriced: 0,
      mixedCurrencies: !priced,
      sources,
      shares: names.flatMap((each, order) =>
        each === 'tasks' || each === 'chats' ? [shareOf(each, order)] : [],
      ),
      links: [],
      cache: null,
      cacheByStation: [],
    });

    observe('split', {
      purposes: split.byPurpose.map(({ purpose, amount, share }) => ({
        purpose,
        amount,
        share,
      })),
      runSpend: split.runSpend?.amount ?? null,
      stations: split.byStation.map(({ kind, share, traced }) => ({
        kind,
        share,
        traced,
      })),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'split',
      'the parts add up',
      seen(observations, 'split'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'the parts add up',
      history: { enumerated: 1 },
      corrupt: saying('split', 'nothing'),
    },
  ],
});
