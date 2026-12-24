// When a station's runs cost much more than they did before.
//
//   10 runs at $0.30, then 10 at $0.60  // → found, against $0.30 a run
import { costOutlierFinding } from '@maintenance/domain/services/usage-detectors/cost-outlier';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { oracleProperty } from '@tanstack/oracles';

import { noting } from './histories';
import {
  DAY_MS,
  factOf,
  MINUTE_MS,
  NOW,
  observeInAnyOrder,
  saidInAnyOrder,
  STATION,
  usageRun,
} from './maintenance-usage-runs.mjs';

interface Runs {
  readonly count: number;
  readonly cost: number | null;
  readonly currency?: string;
  // How many of them succeeded: all, unless it says.
  readonly succeeded?: number;
  // The agent setup: the one of the latest runs, unless it says.
  readonly setup?: 'before' | null;
}

// What a successful run cost on average, over how many runs.
interface Baseline {
  readonly cost: number;
  readonly runs: number;
  readonly currency?: string;
}

// The runs before the latest ones, and what they give to compare with: the runs just before, and those before the setup changed.
const EARLIER = {
  'no runs': { runs: [], just: null, change: null },
  '9 at 0.3': { runs: [{ count: 9, cost: 0.3 }], just: null, change: null },
  '10 at 0.3': {
    runs: [{ count: 10, cost: 0.3 }],
    just: { cost: 0.3, runs: 10 },
    change: null,
  },
  '5 at 9, then 30 at 0.3': {
    runs: [
      { count: 5, cost: 9 },
      { count: 30, cost: 0.3 },
    ],
    just: { cost: 0.3, runs: 30 },
    change: null,
  },
  '10 at 0.3, 5 succeeded': {
    runs: [{ count: 10, cost: 0.3, succeeded: 5 }],
    just: { cost: 0.6, runs: 10 },
    change: null,
  },
  '10 at 0.3, none succeeded': {
    runs: [{ count: 10, cost: 0.3, succeeded: 0 }],
    just: null,
    change: null,
  },
  '10 at 0.3, then 5 with no price': {
    runs: [
      { count: 10, cost: 0.3 },
      { count: 5, cost: null },
    ],
    just: { cost: 0.3, runs: 10 },
    change: null,
  },
  '10 in dollars, then one in euros': {
    runs: [
      { count: 10, cost: 0.3 },
      { count: 1, cost: 0.3, currency: 'EUR' },
    ],
    just: null,
    change: null,
  },
  '10 in euros': {
    runs: [{ count: 10, cost: 0.3, currency: 'EUR' }],
    just: { cost: 0.3, runs: 10, currency: 'EUR' },
    change: null,
  },
  '10 for nothing': {
    runs: [{ count: 10, cost: 0 }],
    just: null,
    change: null,
  },
  // The setup changed just as the latest runs began, so both compare with the same runs.
  '10 at 0.3 on another setup': {
    runs: [{ count: 10, cost: 0.3, setup: 'before' }],
    just: { cost: 0.3, runs: 10 },
    change: null,
  },
  '5 at 9 and 30 at 0.1 on another setup, then 30 at 0.3': {
    runs: [
      { count: 5, cost: 9, setup: 'before' },
      { count: 30, cost: 0.1, setup: 'before' },
      { count: 30, cost: 0.3 },
    ],
    just: { cost: 0.3, runs: 30 },
    change: { cost: 0.1, runs: 30 },
  },
  '10 at 0.9 on another setup, then 10 at 0.3': {
    runs: [
      { count: 10, cost: 0.9, setup: 'before' },
      { count: 10, cost: 0.3 },
    ],
    just: { cost: 0.6, runs: 20 },
    change: { cost: 0.9, runs: 10 },
  },
  '9 at 0.1 on another setup, then 10 at 0.3': {
    runs: [
      { count: 9, cost: 0.1, setup: 'before' },
      { count: 10, cost: 0.3 },
    ],
    just: { cost: 3.9 / 19, runs: 19 },
    change: null,
  },
  // A run with no known setup is no other setup.
  '10 at 0.1 on another setup, then 10 at 0.3 on no known one': {
    runs: [
      { count: 10, cost: 0.1, setup: 'before' },
      { count: 10, cost: 0.3, setup: null },
    ],
    just: { cost: 0.2, runs: 20 },
    change: { cost: 0.1, runs: 10 },
  },
} as const satisfies Record<
  string,
  {
    readonly runs: readonly Runs[];
    readonly just: Baseline | null;
    readonly change: Baseline | null;
  }
>;

type EarlierName = keyof typeof EARLIER;

const EARLIER_NAMES = [
  'no runs',
  '9 at 0.3',
  '10 at 0.3',
  '5 at 9, then 30 at 0.3',
  '10 at 0.3, 5 succeeded',
  '10 at 0.3, none succeeded',
  '10 at 0.3, then 5 with no price',
  '10 in dollars, then one in euros',
  '10 in euros',
  '10 for nothing',
  '10 at 0.3 on another setup',
  '5 at 9 and 30 at 0.1 on another setup, then 30 at 0.3',
  '10 at 0.9 on another setup, then 10 at 0.3',
  '9 at 0.1 on another setup, then 10 at 0.3',
  '10 at 0.1 on another setup, then 10 at 0.3 on no known one',
] as const satisfies readonly EarlierName[];

const earlierOf = (
  name: EarlierName,
): {
  readonly runs: readonly Runs[];
  readonly just: Baseline | null;
  readonly change: Baseline | null;
} => EARLIER[name];

const COUNTS = [4, 5, 10] as const;
const COSTS = [0.19, 0.2, 0.6, 0.9, 1.8] as const;
const SUCCEEDED = ['all', 'two', 'none'] as const;
const CURRENCIES = ['USD', 'EUR', 'USD and one EUR'] as const;
const TASKS = [1, 2] as const;
const SETUPS = [1, 2] as const;
const AGES = ['weeks before', 'just before'] as const;

// So many of the latest runs may follow the earlier ones within the 14 days: the last 10 are the latest.
const LATEST = 10;
const BASELINE_RUNS = 30;

const succeededOf = (
  count: number,
  succeeded: (typeof SUCCEEDED)[number],
): number => {
  if (succeeded === 'all') {
    return count;
  }

  return succeeded === 'two' ? 2 : 0;
};

const toMicros = (amount: number): number => Number(amount.toFixed(6));

oracleProperty({
  id: 'maintenance-cost-outlier',
  law: {
    statement:
      'A cost outlier is found when the last 10 priced runs of the last 14 days cost twice their baseline or more per successful run, from 5 runs on 2 tasks. Where none succeeded, what they cost in all is compared. The baseline is what a successful run cost over the runs just before, or over the runs before the agent setup changed, whichever is lower: at least 10 runs in one currency, at most as many as asked for.',
    authority:
      "cost-outlier.ts: 'Against the runs just before, and those before the agent setup changed', 'A run with no known setup is no other setup', and its finding: 'The baseline is … and the limit is …, 2 times the baseline'. cost-outlier.spec.ts: 'finds nothing when no baseline run succeeded, as there is no cost per successful run to compare with', 'leaves out runs without a price', 'counts only runs from the last 14 days as recent'. That the lower baseline wins is the code's own.",
    limits:
      'At most two agent setups. The wording, tokens, models and examples are left to cost-outlier.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/cost-outlier.ts#costOutlierFinding',
    'src/contexts/maintenance/domain/services/usage-detectors/cost-outlier.ts#againstBaseline',
    'src/contexts/maintenance/domain/services/usage-detectors/cost-outlier.ts#beforeChangeOf',
    'src/contexts/maintenance/domain/services/usage-detectors/cost-outlier.ts#sharedSetupOf',
    'src/contexts/maintenance/domain/services/usage-detectors/cost-outlier.ts#currencyOf',
    'src/contexts/maintenance/domain/services/usage-detectors/cost-outlier.ts#measuredCostOf',
    'src/contexts/maintenance/domain/services/usage-detectors/cost-outlier.ts#baselineCostOf',
  ],
  histories: EARLIER_NAMES.flatMap((earlier) =>
    COUNTS.flatMap((count) =>
      COSTS.flatMap((cost) =>
        SUCCEEDED.flatMap((succeeded) =>
          CURRENCIES.flatMap((currency) =>
            TASKS.flatMap((tasks) =>
              SETUPS.flatMap((setups) =>
                AGES.filter(
                  (age) => age === 'weeks before' || count === LATEST,
                ).map((age) => ({
                  earlier,
                  count,
                  cost,
                  succeeded,
                  currency,
                  tasks,
                  setups,
                  age,
                })),
              ),
            ),
          ),
        ),
      ),
    ),
  ),
  label: (each) =>
    `${each.earlier}, ${each.age}; ${each.count} at ${each.cost} ${each.currency}, ${each.succeeded} succeeded, on ${each.tasks} tasks and ${each.setups} setups`,
  resolve: (history) => history,
  model: ({ earlier, count, cost, succeeded, currency, tasks, setups }) => {
    const { just, change } = earlierOf(earlier);
    const spent = toMicros(
      (count * cost) / (succeededOf(count, succeeded) || 1),
    );
    const limits = [
      { baseline: just, change: false },
      { baseline: setups === 1 ? change : null, change: true },
    ].flatMap((each) =>
      each.baseline && (each.baseline.currency ?? 'USD') === currency
        ? [
            {
              limit: toMicros(toMicros(each.baseline.cost) * 2),
              over: each.baseline.runs,
              beforeSetupChanged: each.change,
            },
          ]
        : [],
    );
    const passed = limits
      .filter((each) => spent >= each.limit)
      .sort((a, b) => a.limit - b.limit);

    return count >= 5 && tasks === 2 && passed.length > 0
      ? {
          spent,
          currency,
          runs: count,
          tasks: 2,
          afterFix: false,
          ...passed[0],
        }
      : null;
  },
  driver: noting((history, observe) => {
    const { earlier, count, cost, currency, tasks, setups, age } = history;
    const before = earlierOf(earlier).runs.flatMap((each) =>
      Array.from({ length: each.count }, (_, index) => ({
        cost:
          each.cost === null
            ? null
            : { amount: each.cost, currency: each.currency ?? 'USD' },
        succeeded: index < (each.succeeded ?? each.count),
        agentFingerprint: each.setup === undefined ? 'config_now' : each.setup,
      })),
    );
    const until =
      NOW.getTime() - (age === 'just before' ? MINUTE_MS : 14 * DAY_MS + 1);
    const runs: UsageRun[] = [
      ...before.map((change, index) =>
        usageRun(
          index,
          `task_${index % 2}`,
          new Date(until - (before.length - index)),
          change,
        ),
      ),
      ...Array.from({ length: count }, (_, index) =>
        usageRun(
          before.length + index,
          `task_${index % tasks}`,
          // The first of them began as the 14 days did.
          new Date(
            index === 0 && age === 'weeks before'
              ? NOW.getTime() - 14 * DAY_MS
              : NOW.getTime() - count + index,
          ),
          {
            cost: {
              amount: cost,
              currency:
                currency === 'EUR' || (currency !== 'USD' && index === 1)
                  ? 'EUR'
                  : 'USD',
            },
            succeeded: index < succeededOf(count, history.succeeded),
            agentFingerprint:
              setups === 2 && index === count - 1
                ? 'config_next'
                : 'config_now',
          },
        ),
      ),
    ];

    observeInAnyOrder(
      observe,
      (inOrder) =>
        costOutlierFinding({
          station: STATION,
          runs: inOrder(runs),
          baselineRuns: BASELINE_RUNS,
          now: NOW,
        }),
      (finding) => {
        if (finding === null) {
          return null;
        }

        const baseline = factOf(finding, 'Baseline') ?? '';

        return {
          spent: finding.measure.value,
          currency: finding.measure.currency,
          runs: finding.runs,
          tasks: finding.tasks,
          limit: finding.measure.threshold,
          over: Number(/over the (\d+) runs/u.exec(baseline)?.[1]),
          afterFix: (
            factOf(finding, 'Cost per successful run') ??
            factOf(finding, 'Cost with no successful run') ??
            'neither after the fix'
          ).includes('after the fix'),
          beforeSetupChanged: baseline.endsWith(
            'before its agent setup changed',
          ),
        };
      },
    );
  }),
  ...saidInAnyOrder('twice the baseline or more per successful run'),
});
