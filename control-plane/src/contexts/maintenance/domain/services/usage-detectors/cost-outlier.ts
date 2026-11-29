import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  everyRunCountsAt,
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
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';

const DAY_MS = 24 * 60 * 60 * 1000;

const COST_OUTLIER_TIMES = 2;

const COST_OUTLIER_RECENT_RUNS = 10;

export const COST_OUTLIER_RECENT_WITHIN_MS = 14 * DAY_MS;

const COST_OUTLIER_MIN_BASELINE_RUNS = 10;

const RULE = USAGE_DETECTOR_RULES['cost-outlier'];

const COST_OUTLIER_SETTLE_RUNS = RULE.settleRuns;

const EVIDENCE = RULE.evidence;

export const COST_OUTLIER_SETTLE_READ = {
  runs: COST_OUTLIER_SETTLE_RUNS * 5,
  cap: COST_OUTLIER_SETTLE_RUNS * 20,
};

const CURRENCY_CODE = /^[A-Za-z]{3}$/;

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

const acceptedOf = (runs: readonly PricedRun[]): number =>
  runs.filter((each) => each.accepted).length;

const tasksOf = (runs: readonly UsageRun[]): number =>
  new Set(runs.map((each) => each.taskId.value)).size;

const totalOf = (runs: readonly PricedRun[]): number =>
  runs.reduce((sum, each) => sum + each.cost.amount, 0);

const measuredCostOf = (runs: readonly PricedRun[]): number =>
  rounded(totalOf(runs) / Math.max(acceptedOf(runs), 1));

const baselineCostOf = (runs: readonly PricedRun[]): number | null => {
  const accepted = acceptedOf(runs);

  return accepted === 0 ? null : rounded(totalOf(runs) / accepted);
};

const agentConfigOf = (runs: readonly UsageRun[]): string | null => {
  const counts = new Map<string, { count: number; last: number }>();

  runs.forEach((each, index) => {
    if (each.agentFingerprint !== null) {
      const seen = counts.get(each.agentFingerprint);
      counts.set(each.agentFingerprint, {
        count: (seen?.count ?? 0) + 1,
        last: index,
      });
    }
  });

  let most: { fingerprint: string; count: number; last: number } | null = null;

  for (const [fingerprint, seen] of counts) {
    if (
      most === null ||
      seen.count > most.count ||
      (seen.count === most.count && seen.last > most.last)
    ) {
      most = { fingerprint, ...seen };
    }
  }

  return most?.fingerprint ?? null;
};

const moneyOf = (amount: number, currency: string): string => {
  const digits = amount < 0.1 ? 3 : 2;

  return CURRENCY_CODE.test(currency)
    ? new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: digits,
      }).format(amount)
    : `${amount.toFixed(digits)} ${currency}`;
};

const unitOf = (currency: string): string => `${currency} per accepted run`;

const timesOf = (ratio: number): string => `${ratio.toFixed(1)}×`;

const tokensOf = (count: number): string => {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`;
  }

  return count >= 1_000
    ? `${(count / 1_000).toFixed(1)}k`
    : String(Math.round(count));
};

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

const inStartOrder = (runs: readonly UsageRun[]): UsageRun[] =>
  [...runs].sort(
    (a, b) =>
      a.beganAt.getTime() - b.beganAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );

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
}

const findingOf = (input: {
  station: UsageStation;
  measured: Measured;
  baseline: Baseline;
}): UsageFinding => {
  const { station, baseline, measured } = input;
  const recent = measured.runs;
  const money = (amount: number) => moneyOf(amount, baseline.currency);
  const ratio = timesOf(measured.value / baseline.amount);
  const costliest = [...recent]
    .sort(
      (a, b) =>
        b.cost.amount - a.cost.amount ||
        a.runId.value.localeCompare(b.runId.value),
    )
    .slice(0, MAX_FINDING_EXAMPLES);
  const accepted = acceptedOf(recent);
  const last = recent[recent.length - 1];
  const which = measured.afterFix
    ? `the ${recent.length} runs after the fix`
    : `the last ${recent.length} runs`;
  const cost: UsageFact =
    accepted === 0
      ? {
          label: 'Cost with no run accepted',
          value: `${money(measured.value)} over ${which}, none of them accepted`,
        }
      : {
          label: 'Cost per accepted run',
          value: `${money(measured.value)} over ${which}`,
        };

  return UsageFinding.found({
    detector: 'cost-outlier',
    stationId: station.id,
    summary:
      accepted === 0
        ? `${station.name} costs ${money(measured.value)} over ${recent.length} runs with none accepted, ${ratio} its baseline of ${money(baseline.amount)} per accepted run`
        : `${station.name} costs ${money(measured.value)} per accepted run, ${ratio} its baseline of ${money(baseline.amount)}`,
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
            ? `${money(baseline.amount)} over the ${baseline.runs} runs before`
            : `${money(baseline.amount)} before the fix`,
      },
      { label: 'Accepted runs', value: `${accepted} of ${recent.length}` },
      tokenFactOf(recent, 'input'),
      tokenFactOf(recent, 'output'),
      tokenFactOf(recent, 'cacheRead'),
      tokenFactOf(recent, 'cacheWrite'),
      { label: 'Model', value: mostUsedOf(recent.map((each) => each.model)) },
      { label: 'Effort', value: mostUsedOf(recent.map((each) => each.effort)) },
    ],
    examples: costliest.map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
      note: `${money(each.cost.amount)}, ${each.accepted ? 'accepted' : 'not accepted'}`,
    })),
  });
};

export const costOutlierRunsToRead = (baselineRuns: number): number =>
  baselineRuns + COST_OUTLIER_RECENT_RUNS;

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
  const before = runs
    .slice(0, runs.length - recent.length)
    .slice(-input.baselineRuns);
  const currency = currencyOf(before);

  if (
    currency === null ||
    before.length < COST_OUTLIER_MIN_BASELINE_RUNS ||
    currencyOf(recent) !== currency ||
    recent.length < EVIDENCE.runs ||
    tasksOf(recent) < EVIDENCE.tasks
  ) {
    return null;
  }

  const amount = baselineCostOf(before);

  if (amount === null || amount <= 0) {
    return null;
  }

  const threshold = rounded(amount * COST_OUTLIER_TIMES);
  const value = measuredCostOf(recent);

  if (value < threshold) {
    return null;
  }

  return findingOf({
    station: input.station,
    measured: { runs: recent, value, afterFix: false },
    baseline: { amount, threshold, currency, runs: before.length },
  });
};

export interface SettleScope {
  readonly onAnyConfig: boolean;
  readonly otherThan: string | null;
}

export const costOutlierSettleScope = (input: {
  finding: UsageFinding;
  fixingSince: Date;
  now: Date;
}): SettleScope | null => {
  const { agentFingerprint } = input.finding;

  if (
    input.now.getTime() >=
    everyRunCountsAt('cost-outlier', input.fixingSince).getTime()
  ) {
    return { onAnyConfig: true, otherThan: null };
  }

  return agentFingerprint === null
    ? null
    : { onAnyConfig: false, otherThan: agentFingerprint };
};

const qualifyingOf = (
  afterFix: readonly UsageRun[],
  scope: SettleScope,
): PricedRun[] =>
  priced(inStartOrder(afterFix)).filter(
    (each) =>
      scope.otherThan === null ||
      (each.agentFingerprint !== null &&
        each.agentFingerprint !== scope.otherThan),
  );

const settleWindowOf = (runs: readonly PricedRun[]): PricedRun[] | null => {
  const tasks = new Set<string>();

  for (const [index, each] of runs.entries()) {
    tasks.add(each.taskId.value);

    if (index + 1 >= COST_OUTLIER_SETTLE_RUNS && tasks.size >= EVIDENCE.tasks) {
      return runs.slice(0, index + 1);
    }
  }

  return null;
};

const waitingOf = (
  qualifying: readonly PricedRun[],
  scope: SettleScope | null,
): UsageSettlingProgress => {
  if (scope === null) {
    return { runs: 0, waitingFor: 'time' };
  }

  if (qualifying.length >= COST_OUTLIER_SETTLE_RUNS) {
    return { runs: COST_OUTLIER_SETTLE_RUNS, waitingFor: 'another-task' };
  }

  return {
    runs: qualifying.length,
    waitingFor: scope.onAnyConfig ? 'runs' : 'runs-on-new-config',
  };
};

export const costOutlierSettling = (input: {
  station: UsageStation;
  afterFix: readonly UsageRun[];
  finding: UsageFinding;
  scope: SettleScope | null;
}): UsageSettling => {
  const { finding, scope } = input;
  const qualifying = scope === null ? [] : qualifyingOf(input.afterFix, scope);
  const window = settleWindowOf(qualifying);
  const { measure } = finding;

  if (!window) {
    return { kind: 'waiting', progress: waitingOf(qualifying, scope) };
  }

  if (
    measure.currency === null ||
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
      },
    }),
  };
};
