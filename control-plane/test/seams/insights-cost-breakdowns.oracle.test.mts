// How a period's spend splits.
//
//   tasks 6, chats 3, reviews 1  // → 6, 3 and 1 of 10; the stations and chats split 9
import {
  type CostLinkCount,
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

// Where the runs of tasks and chats spent it. A tool of the tasks spent 1 of their 6 on models of its own.
const SPENT = {
  tasks: [
    { part: 'harness', key: 'claude_code', amount: 5 },
    { part: 'tool-models', key: null, amount: 1 },
    { part: 'model', key: 'opus', amount: 5 },
    { part: 'station', key: 'station_1', amount: 6 },
    { part: 'repository', key: 'acme/api', amount: 6 },
  ],
  chats: [
    { part: 'harness', key: 'codex', amount: 3 },
    { part: 'model', key: 'gpt', amount: 3 },
    { part: 'station', key: null, amount: 3 },
    { part: 'repository', key: null, amount: 3 },
  ],
} as const;

const FLOWED = {
  tasks: [
    {
      source: { kind: 'model', key: 'opus' },
      target: { kind: 'station', key: 'station_1' },
      amount: 5,
    },
    {
      source: { kind: 'tool-models', key: null },
      target: { kind: 'station', key: 'station_1' },
      amount: 1,
    },
    {
      source: { kind: 'station', key: 'station_1' },
      target: { kind: 'repository', key: 'acme/api' },
      amount: 6,
    },
  ],
  chats: [
    {
      source: { kind: 'model', key: 'gpt' },
      target: { kind: 'station', key: null },
      amount: 3,
    },
    {
      source: { kind: 'station', key: null },
      target: { kind: 'repository', key: null },
      amount: 3,
    },
  ],
} as const;

// What each spender's station read from the cache, in tokens.
const CACHED = {
  tasks: { input: 10, cacheRead: 30, cacheWrite: null, cacheRate: 30 / 40 },
  chats: { input: 20, cacheRead: 0, cacheWrite: 20, cacheRate: 0 },
} as const;
const NO_CACHE = {
  input: null,
  cacheRead: null,
  cacheWrite: null,
  cacheRate: null,
};

const RUNNERS = ['tasks', 'chats'] as const;

type Runner = (typeof RUNNERS)[number];

const isRunner = (name: Name): name is Runner =>
  name === 'tasks' || name === 'chats';

const sharesOf = (name: Runner, order: number): readonly CostShareCount[] =>
  SPENT[name].map((each, offset) => ({
    ...each,
    runs: SOURCES[name].runs,
    stationRuns: name === 'tasks' ? SOURCES[name].runs : 0,
    first: { run: order, offset },
  }));

const linksOf = (name: Runner, order: number): readonly CostLinkCount[] =>
  FLOWED[name].map((each, offset) => ({
    ...each,
    first: { run: order, offset },
  }));

const byAmount = (
  one: { readonly amount: number },
  other: { readonly amount: number },
): number => other.amount - one.amount;

// The flow, stage by stage and the largest first, with whose runs each is of.
const NODES = [
  { of: 'tasks', id: 'model:opus', kind: 'model', key: 'opus' },
  { of: 'chats', id: 'model:gpt', kind: 'model', key: 'gpt' },
  { of: 'tasks', id: 'tool-models:', kind: 'tool-models', key: null },
  { of: 'tasks', id: 'station:station_1', kind: 'station', key: 'station_1' },
  { of: 'chats', id: 'agent-chats:', kind: 'agent-chats', key: null },
  {
    of: 'tasks',
    id: 'repository:acme/api',
    kind: 'repository',
    key: 'acme/api',
  },
  { of: 'chats', id: 'repository:', kind: 'repository', key: null },
] as const;
const LINKS = [
  { of: 'tasks', source: 'model:opus', target: 'station:station_1', amount: 5 },
  { of: 'chats', source: 'model:gpt', target: 'agent-chats:', amount: 3 },
  {
    of: 'tasks',
    source: 'tool-models:',
    target: 'station:station_1',
    amount: 1,
  },
  {
    of: 'tasks',
    source: 'station:station_1',
    target: 'repository:acme/api',
    amount: 6,
  },
  { of: 'chats', source: 'agent-chats:', target: 'repository:', amount: 3 },
] as const;

oracleProperty({
  id: 'insights-cost-breakdowns',
  law: {
    statement:
      'The purposes add up to the whole spend, each once, the largest first. Each set of slices, and the flow from models through stations to repositories, splits only what the runs of stations and Agent chats cost, the largest first, with the chats and the models of tools as kinds of their own. Without a total, such as in two currencies, nothing is split.',
    authority:
      "cost-breakdown.spec.ts: 'counts every run the team paid for in the spend, and splits the runs’ slices against the stations’ and Agent chats’ part', 'adds the sources of one purpose together', 'names the Agent chats as a kind of their own, apart from the stations', 'traces a slice only when Traces lists some of its runs', 'keeps what tools spent on models out of the harness and model slices, as its own slice', 'shows no tool spend where the period has no spend to hold it', and 'shows nothing where the period has no spend'.",
    limits:
      'Not which of two equal amounts comes first, and the counts are given.',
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
    const runners = RUNNERS.filter((each) => names.includes(each));
    const slicesOf = (...parts: readonly CostShareCount['part'][]) =>
      priced
        ? runners
            .flatMap((runner) =>
              SPENT[runner]
                .filter((each) => parts.includes(each.part))
                .map(({ part, key, amount }) => ({
                  kind:
                    part === 'station' && key === null ? 'agent-chats' : part,
                  key,
                  amount,
                  share: amount / byRuns,
                  runs: SOURCES[runner].runs,
                  traced: runner === 'tasks',
                })),
            )
            .sort(byAmount)
        : [];

    return {
      purposes: priced
        ? PURPOSES.filter((each) => amountOf(each) > 0)
            .map((each) => ({
              purpose: each,
              amount: amountOf(each),
              share: amountOf(each) / total,
              runs: names
                .filter((name) => SOURCES[name].purpose === each)
                .reduce((sum, name) => sum + SOURCES[name].runs, 0),
            }))
            .sort(byAmount)
        : [],
      spend: priced ? { amount: total, currency: 'USD' } : null,
      runSpend: priced ? { amount: byRuns, currency: 'USD' } : null,
      meteredSpend: priced ? { amount: 1, currency: 'USD' } : null,
      unpriced: 4,
      mixedCurrencies: !priced,
      harnesses: slicesOf('harness', 'tool-models'),
      models: slicesOf('model', 'tool-models'),
      stations: slicesOf('station'),
      repositories: slicesOf('repository'),
      nodes: NODES.filter((each) => priced && names.includes(each.of)).map(
        ({ id, kind, key }) => ({ id, kind, key }),
      ),
      links: LINKS.filter((each) => priced && names.includes(each.of)).map(
        ({ source, target, amount }) => ({ source, target, amount }),
      ),
      cache: runners.length === 1 && runners[0] ? CACHED[runners[0]] : NO_CACHE,
      // The most input first, and those nobody knows it of last.
      stationCaches: [
        ...(['chats', 'tasks'] as const)
          .filter((each) => names.includes(each))
          .map((each) => ({ stationId: each, ...CACHED[each] })),
        ...names
          .filter((each) => !isRunner(each))
          .map((each) => ({ stationId: each, ...NO_CACHE })),
      ],
    };
  },
  driver: noting(({ names, priced }, observe) => {
    const sources = names.map((each) => SOURCES[each]);
    const runners = names.filter(isRunner);
    const totalsOf = (name: Runner) => {
      const { input, cacheRead, cacheWrite } = CACHED[name];

      return { input, cacheRead, cacheWrite };
    };
    const total = sources.reduce((sum, each) => sum + each.amount, 0);
    const split = costBreakdownFrom({
      spend: priced ? { amount: total, currency: 'USD' } : null,
      meteredSpend: { amount: 1, currency: 'USD' },
      unpriced: 4,
      mixedCurrencies: !priced,
      sources,
      shares: names.flatMap((each, order) =>
        isRunner(each) ? sharesOf(each, order) : [],
      ),
      links: names.flatMap((each, order) =>
        isRunner(each) ? linksOf(each, order) : [],
      ),
      cache: runners.length === 1 && runners[0] ? totalsOf(runners[0]) : null,
      cacheByStation: names.map((each, order) => ({
        stationId: each,
        first: order,
        cache: isRunner(each) ? totalsOf(each) : null,
      })),
    });

    observe('split', {
      purposes: split.byPurpose,
      spend: split.spend,
      runSpend: split.runSpend,
      meteredSpend: split.meteredSpend,
      unpriced: split.unpriced,
      mixedCurrencies: split.mixedCurrencies,
      harnesses: split.byHarness,
      models: split.byModel,
      stations: split.byStation,
      repositories: split.byRepository,
      nodes: split.nodes,
      links: split.links,
      cache: split.cache,
      stationCaches: split.cacheByStation,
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
