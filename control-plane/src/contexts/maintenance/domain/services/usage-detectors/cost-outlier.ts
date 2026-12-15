import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import { counted } from '@maintenance/domain/services/usage-detectors/finding-text';
import { moneyOf } from '@maintenance/domain/services/usage-detectors/money';
import { tokensOf } from '@maintenance/domain/services/usage-detectors/tokens';
import {
  agentConfigOf,
  inStartOrder,
  onSettleScope,
  type SettleScope,
  settleWaitingOf,
  settleWindowOf,
  tasksOf,
  type UsageDetection,
} from '@maintenance/domain/services/usage-detectors/usage-detection';
import {
  type FindingProse,
  listedParts,
  type ProsePart,
  station as stationPart,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import {
  DAY_MS,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import {
  MAX_FINDING_EXAMPLES,
  type UsageFact,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  RunTokens,
  UsageRun,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';
import { firstOf } from '@shared-kernel/domain/item-at';

export const COST_OUTLIER_TIMES = 2;

const COST_OUTLIER_RECENT_RUNS = 10;

export const COST_OUTLIER_RECENT_WITHIN_MS = 14 * DAY_MS;

const COST_OUTLIER_MIN_BASELINE_RUNS = 10;

// How far back it looks for the runs before the agent setup changed.
const COST_OUTLIER_SINCE_CHANGE_RUNS = 100;

const RULE = USAGE_DETECTOR_RULES['cost-outlier'];

const COST_OUTLIER_SETTLE_RUNS = RULE.settle.runs;

const EVIDENCE = RULE.evidence;

const COST_OUTLIER_SETTLE_READ = {
  runs: COST_OUTLIER_SETTLE_RUNS * 5,
  cap: COST_OUTLIER_SETTLE_RUNS * 20,
};

interface PricedRun extends UsageRun {
  readonly cost: NonNullable<UsageRun['cost']>;
}

const rounded = (amount: number): number =>
  Math.round(amount * 1_000_000) / 1_000_000;

const priced = (runs: readonly UsageRun[]): PricedRun[] =>
  runs.flatMap((each) => (each.cost ? [{ ...each, cost: each.cost }] : []));

const currencyOf = (runs: readonly PricedRun[]): string | null => {
  const currencies = new Set(runs.map((each) => each.cost.currency));
  const [currency] = currencies;

  return currencies.size === 1 ? currency : null;
};

const succeededOf = (runs: readonly PricedRun[]): number =>
  runs.filter((each) => each.succeeded).length;

const totalOf = (runs: readonly PricedRun[]): number =>
  runs.reduce((sum, each) => sum + each.cost.amount, 0);

const measuredCostOf = (runs: readonly PricedRun[]): number =>
  rounded(totalOf(runs) / Math.max(succeededOf(runs), 1));

const baselineCostOf = (runs: readonly PricedRun[]): number | null => {
  const succeeded = succeededOf(runs);

  return succeeded === 0 ? null : rounded(totalOf(runs) / succeeded);
};

const unitOf = (currency: string): string => `${currency} per successful run`;

// A finding stored before handed-on runs counted compares with no newer cost.
const PER_ACCEPTED_RUN = ' per accepted run';

const timesOf = (ratio: number): string => `${ratio.toFixed(1)}×`;

const TOKEN_LABELS: Readonly<Record<keyof RunTokens, string>> = {
  input: 'Input tokens',
  output: 'Output tokens',
  cacheRead: 'Cache read tokens',
  cacheWrite: 'Cache write tokens',
};

const tokenFactOf = (
  runs: readonly UsageRun[],
  part: keyof RunTokens,
): UsageFact => {
  const counts = runs.flatMap((each) => {
    const count = each.tokens[part];

    return count === null ? [] : [count];
  });

  return {
    label: TOKEN_LABELS[part],
    value:
      counts.length === 0
        ? 'Not reported'
        : `${tokensOf(counts.reduce((sum, each) => sum + each, 0) / counts.length)} per run`,
  };
};

const TOKEN_PARTS: readonly (keyof RunTokens)[] = [
  'cacheRead',
  'cacheWrite',
  'input',
  'output',
];

const TOKEN_NAMES: Readonly<Record<keyof RunTokens, string>> = {
  cacheRead: 'cache read',
  cacheWrite: 'cache write',
  input: 'input',
  output: 'output',
};

const averageTokensOf = (
  runs: readonly UsageRun[],
  part: keyof RunTokens,
): string | null => {
  const counts = runs.flatMap((each) => {
    const count = each.tokens[part];

    return count === null ? [] : [count];
  });

  return counts.length === 0
    ? null
    : tokensOf(counts.reduce((sum, each) => sum + each, 0) / counts.length);
};

const tokensProseOf = (runs: readonly UsageRun[]): ProsePart[] | null => {
  const reported = TOKEN_PARTS.flatMap((part) => {
    const average = averageTokensOf(runs, part);

    return average === null
      ? []
      : [[value(average), text(` ${TOKEN_NAMES[part]}`)]];
  });

  return reported.length === 0
    ? null
    : [
        text('On average a run uses '),
        ...listedParts(reported),
        text(' tokens.'),
      ];
};

const rankedOf = (values: readonly (string | null)[]): string[] => {
  const counts = new Map<string, number>();

  for (const each of values) {
    if (each !== null) {
      counts.set(each, (counts.get(each) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([each]) => each);
};

const modelProseOf = (runs: readonly UsageRun[]): ProsePart[] | null => {
  const model = firstOf(rankedOf(runs.map((each) => each.model)));
  const effort = firstOf(rankedOf(runs.map((each) => each.effort)));

  if (model === undefined) {
    return null;
  }

  return [
    text('Most runs use '),
    value(model),
    ...(effort === undefined
      ? []
      : [text(' at '), value(effort), text(' effort')]),
    text('.'),
  ];
};

const mostUsedOf = (values: readonly (string | null)[]): string => {
  const counts = new Map<string, number>();

  for (const value of values) {
    if (value !== null) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }

  const ranked = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

  return ranked.length === 0
    ? 'Not reported'
    : ranked.map(([value]) => value).join(', ');
};

interface Measured {
  readonly runs: readonly PricedRun[];
  readonly value: number;
  readonly afterFix: boolean;
}

interface Baseline {
  readonly amount: number;
  readonly threshold: number;
  readonly currency: string;
  readonly runs: number;
  readonly beforeChange: boolean;
}

const sinceOf = (baseline: Baseline): string =>
  baseline.beforeChange ? 'before its agent setup changed' : 'before';

// A run with no known setup is no other setup.
const sharedSetupOf = (runs: readonly PricedRun[]): string | null => {
  const setups = [
    ...new Set(
      runs.flatMap((each) =>
        each.agentFingerprint === null ? [] : [each.agentFingerprint],
      ),
    ),
  ];

  return setups.length === 1 ? (firstOf(setups) ?? null) : null;
};

// The runs before the recent runs' setup took over; empty when it did not change.
const beforeChangeOf = (
  earlier: readonly PricedRun[],
  recent: readonly PricedRun[],
  count: number,
): readonly PricedRun[] => {
  const setup = sharedSetupOf(recent);
  let since = earlier.length;

  while (
    setup !== null &&
    since > 0 &&
    [setup, null].includes(earlier[since - 1]?.agentFingerprint ?? null)
  ) {
    since -= 1;
  }

  return setup === null || since === earlier.length
    ? []
    : earlier.slice(0, since).slice(-count);
};

const costProseOf = (input: {
  station: UsageStation;
  measured: Measured;
  baseline: Baseline;
  which: string;
}): FindingProse => {
  const { station, baseline, measured, which } = input;
  const recent = measured.runs;
  const money = (amount: number) => moneyOf(amount, baseline.currency);
  const succeeded = succeededOf(recent);
  const times = (measured.value / baseline.amount).toFixed(1);
  const before =
    baseline.runs > 0
      ? ` over the ${counted(baseline.runs, 'run', 'runs')} ${sinceOf(baseline)}`
      : ' before the fix';
  const limit: ProsePart[] = [
    text('The baseline is '),
    value(money(baseline.amount)),
    text(`${before}, and the limit is `),
    value(money(baseline.threshold)),
    text(`, ${COST_OUTLIER_TIMES} times the baseline.`),
  ];
  const first: ProsePart[] =
    succeeded === 0
      ? [
          text('Runs at '),
          stationPart(station),
          text(' cost '),
          value(money(measured.value)),
          text(` in all over ${which}, and none of them succeeded. `),
          ...limit,
        ]
      : [
          text('A successful run at '),
          stationPart(station),
          text(' costs '),
          value(money(measured.value)),
          text(` over ${which}. `),
          ...limit,
          text(' '),
          value(succeeded),
          text(` of ${counted(recent.length, 'run', 'runs')} succeeded.`),
        ];
  const usage = [tokensProseOf(recent), modelProseOf(recent)].flatMap((each) =>
    each === null ? [] : [each],
  );

  return {
    headline:
      succeeded === 0
        ? `${station.name} runs cost ${COST_OUTLIER_TIMES} times their baseline or more and none succeeded`
        : `${station.name} runs cost ${times} times their baseline`,
    paragraphs: [
      first,
      ...(usage.length === 0
        ? []
        : [
            usage.flatMap((each, index) =>
              index === 0 ? each : [text(' '), ...each],
            ),
          ]),
    ],
    share: null,
    proposal: null,
    examplesLead: 'Most expensive runs, one a task',
  };
};

const costliestPerTaskOf = (runs: readonly PricedRun[]): PricedRun[] => {
  const seen = new Set<string>();

  return [...runs]
    .sort(
      (a, b) =>
        b.cost.amount - a.cost.amount ||
        a.runId.value.localeCompare(b.runId.value),
    )
    .filter((each) => {
      const first = !seen.has(each.taskId.value);

      seen.add(each.taskId.value);
      return first;
    });
};

const findingOf = (input: {
  station: UsageStation;
  measured: Measured;
  baseline: Baseline;
}): UsageFinding => {
  const { station, baseline, measured } = input;
  const recent = measured.runs;
  const money = (amount: number) => moneyOf(amount, baseline.currency);
  const ratio = timesOf(measured.value / baseline.amount);
  const costliest = costliestPerTaskOf(recent).slice(0, MAX_FINDING_EXAMPLES);
  const succeeded = succeededOf(recent);
  const last = recent[recent.length - 1];
  const which = measured.afterFix
    ? `the ${counted(recent.length, 'run', 'runs')} after the fix`
    : `the last ${counted(recent.length, 'run', 'runs')}`;
  const cost: UsageFact =
    succeeded === 0
      ? {
          label: 'Cost with no successful run',
          value: `${money(measured.value)} over ${which}, none of them succeeded`,
        }
      : {
          label: 'Cost per successful run',
          value: `${money(measured.value)} over ${which}`,
        };

  return UsageFinding.found({
    detector: 'cost-outlier',
    stationId: station.id,
    subject: null,
    proposal: null,
    summary:
      succeeded === 0
        ? `${station.name} costs ${money(measured.value)} over ${counted(recent.length, 'run', 'runs')} with none succeeding, ${ratio} its baseline of ${money(baseline.amount)} per successful run`
        : `${station.name} costs ${money(measured.value)} per successful run, ${ratio} its baseline of ${money(baseline.amount)}`,
    measure: {
      value: measured.value,
      threshold: baseline.threshold,
      unit: unitOf(baseline.currency),
      currency: baseline.currency,
    },
    runs: recent.length,
    tasks: tasksOf(recent),
    from: recent[0].beganAt,
    to: last.beganAt,
    agentFingerprint: agentConfigOf(recent),
    facts: [
      cost,
      {
        label: 'Baseline',
        value:
          baseline.runs > 0
            ? `${money(baseline.amount)} over the ${counted(baseline.runs, 'run', 'runs')} ${sinceOf(baseline)}`
            : `${money(baseline.amount)} before the fix`,
      },
      { label: 'Successful runs', value: `${succeeded} of ${recent.length}` },
      tokenFactOf(recent, 'input'),
      tokenFactOf(recent, 'output'),
      tokenFactOf(recent, 'cacheRead'),
      tokenFactOf(recent, 'cacheWrite'),
      { label: 'Model', value: mostUsedOf(recent.map((each) => each.model)) },
      { label: 'Effort', value: mostUsedOf(recent.map((each) => each.effort)) },
    ],
    prose: costProseOf({ station, measured, baseline, which }),
    examples: costliest.map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      beganAt: each.beganAt,
      note: `${money(each.cost.amount)}, ${each.succeeded ? 'succeeded' : 'did not succeed'}`,
      output: null,
      steps: [],
    })),
    namedTasks: [],
  });
};

const costOutlierRunsToRead = (baselineRuns: number): number =>
  baselineRuns + COST_OUTLIER_SINCE_CHANGE_RUNS;

const againstBaseline = (input: {
  station: UsageStation;
  recent: readonly PricedRun[];
  before: readonly PricedRun[];
  beforeChange: boolean;
}): UsageFinding | null => {
  const { recent, before } = input;
  const currency = currencyOf(before);
  const amount = baselineCostOf(before);

  if (
    currency === null ||
    before.length < COST_OUTLIER_MIN_BASELINE_RUNS ||
    currencyOf(recent) !== currency ||
    amount === null ||
    amount <= 0
  ) {
    return null;
  }

  const threshold = rounded(amount * COST_OUTLIER_TIMES);
  const value = measuredCostOf(recent);

  return value < threshold
    ? null
    : findingOf({
        station: input.station,
        measured: { runs: recent, value, afterFix: false },
        baseline: {
          amount,
          threshold,
          currency,
          runs: before.length,
          beforeChange: input.beforeChange,
        },
      });
};

// Against the runs just before, and those before the agent setup changed.
export const costOutlierFinding = (input: {
  station: UsageStation;
  runs: readonly UsageRun[];
  baselineRuns: number;
  now: Date;
}): UsageFinding | null => {
  const runs = priced(inStartOrder(input.runs));
  const since = input.now.getTime() - COST_OUTLIER_RECENT_WITHIN_MS;
  const recent = runs
    .slice(-COST_OUTLIER_RECENT_RUNS)
    .filter((each) => each.beganAt.getTime() >= since);
  const earlier = runs.slice(0, runs.length - recent.length);

  if (recent.length < EVIDENCE.runs || tasksOf(recent) < EVIDENCE.tasks) {
    return null;
  }

  const found = [
    againstBaseline({
      station: input.station,
      recent,
      before: earlier.slice(-input.baselineRuns),
      beforeChange: false,
    }),
    againstBaseline({
      station: input.station,
      recent,
      before: beforeChangeOf(earlier, recent, input.baselineRuns),
      beforeChange: true,
    }),
  ].flatMap((each) => (each ? [each] : []));

  return (
    firstOf(
      [...found].sort((a, b) => a.measure.threshold - b.measure.threshold),
    ) ?? null
  );
};

// How many times its baseline a finding's cost was: never less than its bar's.
export const costTimesOf = (measure: {
  readonly value: number;
  readonly threshold: number;
}): number =>
  measure.threshold > 0
    ? Math.max(
        COST_OUTLIER_TIMES,
        Math.round(
          ((measure.value * COST_OUTLIER_TIMES) / measure.threshold) * 100,
        ) / 100,
      )
    : COST_OUTLIER_TIMES;

const qualifyingOf = (
  afterFix: readonly UsageRun[],
  scope: SettleScope,
): PricedRun[] => onSettleScope(priced(inStartOrder(afterFix)), scope);

export const costOutlierSettling = (input: {
  station: UsageStation;
  afterFix: readonly UsageRun[];
  finding: UsageFinding;
  scope: SettleScope | null;
}): UsageSettling => {
  const { finding, scope } = input;
  const qualifying = scope === null ? [] : qualifyingOf(input.afterFix, scope);
  const window = settleWindowOf(qualifying, {
    runs: COST_OUTLIER_SETTLE_RUNS,
    tasks: EVIDENCE.tasks,
  });
  const { measure } = finding;

  if (!window) {
    return {
      kind: 'waiting',
      progress: settleWaitingOf(
        qualifying.length,
        COST_OUTLIER_SETTLE_RUNS,
        scope,
      ),
    };
  }

  if (
    measure.currency === null ||
    measure.unit.endsWith(PER_ACCEPTED_RUN) ||
    window.some((each) => each.cost.currency !== measure.currency)
  ) {
    return { kind: 'incomparable' };
  }

  const value = measuredCostOf(window);

  if (value < measure.threshold) {
    return { kind: 'under' };
  }

  return {
    kind: 'over',
    finding: findingOf({
      station: input.station,
      measured: { runs: window, value, afterFix: true },
      baseline: {
        amount: measure.threshold / COST_OUTLIER_TIMES,
        threshold: measure.threshold,
        currency: measure.currency,
        runs: 0,
        beforeChange: false,
      },
    }),
  };
};

export const costOutlier: UsageDetection = {
  read: {
    kept: 'priced',
    settle: COST_OUTLIER_SETTLE_READ,
    latest: costOutlierRunsToRead,
  },
  findings: (input) => {
    const finding = costOutlierFinding(input);

    return finding ? [finding] : [];
  },
  settling: costOutlierSettling,
  removed: () => false,
};
