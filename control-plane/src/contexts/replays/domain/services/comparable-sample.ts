import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PAIRED_REPEATS } from '@replays/domain/value-objects/replay-repeats';
import type { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

export type PricedFrom = 'replay' | 'live-runs';

export interface CeilingShortfall {
  readonly purpose: 'comparison' | 'calibration';
  readonly perRun: Money;
  readonly pricedFrom: PricedFrom;
  readonly needed: Money;
  readonly ceiling: Money;
  readonly tasks: number;
}

const CENTS = 100;

const roundedUp = (amount: number, currency: string): Money =>
  Money.of(Math.ceil(amount * CENTS) / CENTS, currency);

// Older replays may predate a price change, and one cut short may have run only its cheap runs.
export const observedCostPerRun = (
  liveReplays: readonly Replay[],
  currency: string,
): Money | null => {
  const pricedIn = (replay: Replay): Money[] =>
    replay.entries.flatMap((each) =>
      each.totalCost?.currency === currency ? [each.totalCost] : [],
    );
  const priced = [...liveReplays]
    .sort((one, other) => other.startedAt.getTime() - one.startedAt.getTime())
    .filter((each) => pricedIn(each).length > 0);
  const newest =
    priced.find((each) => each.current === 'finished') ?? firstOf(priced);
  const costs = newest === undefined ? [] : pricedIn(newest);
  const spent = costs.reduce(
    (sum, each) => sum.plus(each),
    Money.none(currency),
  );

  return costs.length > 0 && spent.amount > 0
    ? Money.of(spent.amount / costs.length, currency)
    : null;
};

export const liveCostPerRunOf = (
  replays: readonly Replay[],
  candidates: readonly Pick<Candidate, 'id' | 'fingerprint'>[],
  live: StationFingerprint,
  currency: string,
): Money | null =>
  observedCostPerRun(
    replays.filter((replay) =>
      candidates.some(
        (each) =>
          each.id.equals(replay.candidateId) && each.fingerprint.equals(live),
      ),
    ),
    currency,
  );

// The live runs of its own a config needs before it is priced, when the station ran another config before it.
export const MIN_LIVE_RUNS_OF_CONFIG = 3;

// The latest priced live runs a config's price averages.
export const PRICED_LIVE_RUNS = 20;

export interface LiveRunsOfConfig {
  readonly onConfig: number;
  readonly onOtherConfigs: number;
  readonly latestCosts: readonly Money[];
}

export type ConfigPrice =
  | {
      readonly kind: 'priced';
      readonly perRun: Money;
      readonly from: PricedFrom;
    }
  | { readonly kind: 'unpriced' }
  | {
      readonly kind: 'awaiting-live-runs';
      readonly runs: number;
      readonly needed: number;
    };

// What a run of the live config costs, only from runs of that config: its newest priced replay, else its own live runs.
export const configPriceOf = (
  replayed: Money | null,
  live: LiveRunsOfConfig,
  currency: string,
): ConfigPrice => {
  if (replayed) {
    return { kind: 'priced', perRun: replayed, from: 'replay' };
  }
  if (live.onConfig < MIN_LIVE_RUNS_OF_CONFIG && live.onOtherConfigs > 0) {
    return {
      kind: 'awaiting-live-runs',
      runs: live.onConfig,
      needed: MIN_LIVE_RUNS_OF_CONFIG,
    };
  }

  const costs = live.latestCosts.filter((each) => each.currency === currency);
  const spent = costs.reduce(
    (sum, each) => sum.plus(each),
    Money.none(currency),
  );

  return costs.length > 0 && spent.amount > 0
    ? {
        kind: 'priced',
        perRun: Money.of(spent.amount / costs.length, currency),
        from: 'live-runs',
      }
    : { kind: 'unpriced' };
};

export const perRunOf = (price: ConfigPrice | null): Money | null =>
  price?.kind === 'priced' ? price.perRun : null;

// The seed replays every task of the set in turn, so reaching enough searched tasks takes a share of held-out ones too; a capped seed spends its whole share. What is left must pay for one candidate, priced like the live config, on as many tasks as the gate needs, and for holding it out on as many.
export const comparableShortfall = (
  budget: SearchBudget,
  split: HeldOutSplit,
  calibrates: boolean,
  price: ConfigPrice | null,
): CeilingShortfall | null => {
  if (price?.kind !== 'priced' || split.searched.length === 0) {
    return null;
  }

  const { perRun } = price;

  const { ceiling } = budget;
  const tasks = Math.min(MIN_PAIRED_TASKS, split.searched.length);
  const shares = budget.splitCeiling(split, calibrates);
  const seedFull =
    perRun.amount * split.runs * budget.seedRepeats + shares.oracle.amount;
  const seedLeast =
    (perRun.amount * tasks * split.runs) / split.searched.length;
  const seedShare = shares.seedReplay.amount;
  const fixed =
    budget.comparisonCost(perRun, tasks).amount +
    budget.comparisonCost(
      perRun,
      Math.min(MIN_PAIRED_TASKS, split.heldOut.length),
    ).amount;
  const agentRun = shares.agentRun.amount;
  const seedSpend = Math.min(seedFull, seedShare);

  if (
    seedLeast <= seedShare &&
    seedSpend + fixed + agentRun <= ceiling.amount
  ) {
    return null;
  }

  const seedPart = seedShare / ceiling.amount;
  const agentPart = agentRun / ceiling.amount;
  const capped =
    1 - seedPart - agentPart > 0
      ? fixed / (1 - seedPart - agentPart)
      : Number.POSITIVE_INFINITY;
  const uncapped = (seedFull + fixed) / Math.max(0.01, 1 - agentPart);
  const forSeed = seedShare > 0 ? seedLeast / seedPart : uncapped;

  return {
    purpose: 'comparison',
    perRun,
    pricedFrom: price.from,
    needed: roundedUp(
      Math.max(forSeed, Math.min(capped, uncapped)),
      ceiling.currency,
    ),
    ceiling,
    tasks,
  };
};

export const calibrationCost = (perRun: Money, minTasks: number): Money =>
  perRun.scaled(PAIRED_REPEATS * minTasks, 1);

// The seed of a calibrating search, of a budget that affords the split, must reach the standard's fewest paired tasks within its share, or it ends uncalibrated after spending it.
export const calibrationShortfall = (
  budget: SearchBudget,
  split: HeldOutSplit,
  price: ConfigPrice | null,
  minTasks: number,
): CeilingShortfall | null => {
  if (price?.kind !== 'priced') {
    return null;
  }

  const { perRun } = price;
  const cost = calibrationCost(perRun, minTasks);
  const { seedReplay } = budget.splitCeiling(split, true);
  const { ceiling } = budget;

  if (cost.isWithin(seedReplay)) {
    return null;
  }

  return {
    purpose: 'calibration',
    perRun,
    pricedFrom: price.from,
    needed: roundedUp(
      (ceiling.amount * cost.amount) / seedReplay.amount,
      ceiling.currency,
    ),
    ceiling,
    tasks: minTasks,
  };
};
