import type {
  MoneyResponseDto,
  RunUsageChangeResponseDto,
  RunUsageResponseDto,
} from '@/lib/api';
import { counted, formatShortDuration, spentIn } from '@/lib/inbox';

type RunUsage = RunUsageResponseDto;
type RunUsageChange = RunUsageChangeResponseDto;

export type UsageRow = {
  readonly label: string;
  readonly candidate: string;
  readonly live: string;
  readonly change: string;
};

type Measure<T> = {
  readonly label: string;
  readonly of: (usage: RunUsage | RunUsageChange) => T | null;
  readonly shown: (value: T) => string;
  readonly size: (value: T) => number;
  readonly unsigned: (value: T) => T;
};

const NONE = '–';
const SAME = 'Same';

const money = (spent: MoneyResponseDto): string =>
  spentIn(spent.amount, spent.currency);

const COST: Measure<MoneyResponseDto> = {
  label: 'Cost',
  of: (usage) => usage.totalCost,
  shown: money,
  size: (spent) => spent.amount,
  unsigned: (spent) => ({ ...spent, amount: Math.abs(spent.amount) }),
};

const TOOL_MODELS: Measure<MoneyResponseDto> = {
  ...COST,
  label: 'Tool models',
  of: (usage) => usage.meteredCost,
};

const TOKENS: Measure<number> = {
  label: 'Harness tokens',
  of: (usage) => usage.tokens,
  shown: (count) => counted(Math.round(count)),
  size: (count) => count,
  unsigned: Math.abs,
};

const WALL_TIME: Measure<number> = {
  ...TOKENS,
  label: 'Wall time',
  of: (usage) => usage.ms,
  shown: (ms) => formatShortDuration(Math.round(ms)),
};

const shownOf = <T>(measure: Measure<T>, usage: RunUsage | null): string => {
  const value = usage && measure.of(usage);

  return value === null ? NONE : measure.shown(value);
};

const changeOf = <T>(
  measure: Measure<T>,
  change: RunUsageChange | null,
): string => {
  const by = change && measure.of(change);

  if (by === null) {
    return NONE;
  }

  const size = measure.size(by);

  return size === 0
    ? SAME
    : `${size > 0 ? '+' : '−'}${measure.shown(measure.unsigned(by))}`;
};

const rowOf =
  (
    candidate: RunUsage | null,
    live: RunUsage | null,
    change: RunUsageChange | null,
  ) =>
  <T>(measure: Measure<T>): UsageRow => ({
    label: measure.label,
    candidate: shownOf(measure, candidate),
    live: shownOf(measure, live),
    change: changeOf(measure, change),
  });

const spentOnTools = (
  ...usages: readonly (RunUsage | RunUsageChange | null)[]
): boolean => usages.some((usage) => (usage?.meteredCost?.amount ?? 0) !== 0);

export const usageRows = (
  candidate: RunUsage | null,
  live: RunUsage | null,
  change: RunUsageChange | null,
): readonly UsageRow[] => {
  const row = rowOf(candidate, live, change);

  return [
    row(COST),
    ...(spentOnTools(candidate, live, change) ? [row(TOOL_MODELS)] : []),
    row(TOKENS),
    row(WALL_TIME),
  ];
};

export const usageTitle = ({ runs }: RunUsage): string =>
  `Mean of ${counted(runs)} compared ${runs === 1 ? 'run' : 'runs'}`;

const everyRunPriced = ({ runs, pricedRuns }: RunUsage): boolean =>
  pricedRuns === runs;

const pricedOf = (side: string, { runs, pricedRuns }: RunUsage): string =>
  `${counted(pricedRuns)} of ${counted(runs)} ${side} ${runs === 1 ? 'run' : 'runs'}`;

export const pricedRunsNote = (
  candidate: RunUsage,
  live: RunUsage | null,
): string | null => {
  if (everyRunPriced(candidate) && (live === null || everyRunPriced(live))) {
    return null;
  }

  return live === null
    ? `Known price: ${pricedOf('candidate', candidate)}.`
    : `Known price: ${pricedOf('candidate', candidate)}, ${pricedOf('live', live)}. Cost change needs a known price for every run.`;
};
