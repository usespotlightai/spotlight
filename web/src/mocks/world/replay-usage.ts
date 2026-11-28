import type {
  MoneyResponseDto,
  ReplayedCandidateResponseDto,
  RunUsageChangeResponseDto,
  RunUsageResponseDto,
} from '@/lib/api';

type MeanUse = {
  readonly pricedRuns?: number;
  readonly cost: number;
  readonly tools?: number;
  readonly tokens: number;
  readonly ms: number;
};

const usd = (amount: number): MoneyResponseDto => ({
  amount: Math.round(amount * 1_000_000) / 1_000_000,
  currency: 'USD',
});

export const usageOf = (runs: number, use: MeanUse): RunUsageResponseDto => {
  const pricedRuns = use.pricedRuns ?? runs;
  return {
    runs,
    pricedRuns,
    totalCost: pricedRuns === 0 ? null : usd(use.cost),
    meteredCost: pricedRuns === 0 ? null : usd(use.tools ?? 0),
    tokens: use.tokens,
    ms: use.ms,
  };
};

const everyRunPriced = ({ runs, pricedRuns }: RunUsageResponseDto): boolean =>
  pricedRuns === runs;

const moneyChange = (
  candidate: MoneyResponseDto | null,
  live: MoneyResponseDto | null,
): MoneyResponseDto | null =>
  candidate && live ? usd(candidate.amount - live.amount) : null;

const delta = (candidate: number | null, live: number | null): number | null =>
  candidate === null || live === null ? null : candidate - live;

export const usageChange = (
  candidate: RunUsageResponseDto,
  live: RunUsageResponseDto,
): RunUsageChangeResponseDto => {
  const costsCompare = everyRunPriced(candidate) && everyRunPriced(live);

  return {
    totalCost: costsCompare
      ? moneyChange(candidate.totalCost, live.totalCost)
      : null,
    meteredCost: costsCompare
      ? moneyChange(candidate.meteredCost, live.meteredCost)
      : null,
    tokens: delta(candidate.tokens, live.tokens),
    ms: delta(candidate.ms, live.ms),
  };
};

export const comparedUsage = (
  runs: number,
  candidate: MeanUse,
  live: MeanUse,
): Pick<
  ReplayedCandidateResponseDto,
  'usageOnCompared' | 'usageChangeOverLive'
> => ({
  usageOnCompared: usageOf(runs, candidate),
  usageChangeOverLive: usageChange(
    usageOf(runs, candidate),
    usageOf(runs, live),
  ),
});
