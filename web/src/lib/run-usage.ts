import type {
  MoneyResponseDto,
  RunUsageChangeResponseDto,
  RunUsageResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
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
const SAME = t('runs.runUsage.same');

const money = (spent: MoneyResponseDto): string =>
  spentIn(spent.amount, spent.currency);

const COST: Measure<MoneyResponseDto> = {
  label: t('runs.runUsage.cost'),
  of: (usage) => usage.totalCost,
  shown: money,
  size: (spent) => spent.amount,
  unsigned: (spent) => ({ ...spent, amount: Math.abs(spent.amount) }),
};

const TOOL_MODELS: Measure<MoneyResponseDto> = {
  ...COST,
  label: t('runs.runUsage.toolModels'),
  of: (usage) => usage.meteredCost,
};

const TOKENS: Measure<number> = {
  label: t('runs.runUsage.harnessTokens'),
  of: (usage) => usage.tokens,
  shown: (count) => counted(Math.round(count)),
  size: (count) => count,
  unsigned: Math.abs,
};

const WALL_TIME: Measure<number> = {
  ...TOKENS,
  label: t('runs.runUsage.wallTime'),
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
  t('runs.runUsage.meanOfRunsComparedRuns', {
    count: runs,
    runs: counted(runs),
  });

const everyRunPriced = ({ runs, pricedRuns }: RunUsage): boolean =>
  pricedRuns === runs;

const candidatePricedOf = ({ runs, pricedRuns }: RunUsage): string =>
  t('runs.runUsage.pricedCandidateRuns', {
    count: runs,
    priced: counted(pricedRuns),
    runs: counted(runs),
  });

const livePricedOf = ({ runs, pricedRuns }: RunUsage): string =>
  t('runs.runUsage.pricedLiveRuns', {
    count: runs,
    priced: counted(pricedRuns),
    runs: counted(runs),
  });

export const pricedRunsNote = (
  candidate: RunUsage,
  live: RunUsage | null,
): string | null => {
  if (everyRunPriced(candidate) && (live === null || everyRunPriced(live))) {
    return null;
  }

  return live === null
    ? t('runs.runUsage.knownPriceOfCandidate', {
        candidate: candidatePricedOf(candidate),
      })
    : t('runs.runUsage.knownPriceOfCandidateAndLive', {
        candidate: candidatePricedOf(candidate),
        live: livePricedOf(live),
      });
};
