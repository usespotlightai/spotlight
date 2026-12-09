import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import {
  CALIBRATION_JUDGINGS,
  judgingCost,
  runsPaidBy,
} from '@replays/domain/services/judging-price';
import { REPLAY_RUNS_AT_ONCE } from '@replays/domain/services/replay-dispatch';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { MAX_CEILING, Money } from '@replays/domain/value-objects/money.vo';
import { PAIRED_REPEATS } from '@replays/domain/value-objects/replay-repeats';
import type { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';

export type PricedFrom = 'replay' | 'live-runs';

export interface CeilingShortfall {
  readonly purpose: 'comparison' | 'calibration';
  readonly perRun: Money;
  readonly pricedFrom: PricedFrom;
  readonly needed: Money;
  readonly ceiling: Money;
  readonly tasks: number;
}

// Held as money first, to the micro, so float noise in a ratio never rounds a whole cent up to the next.
const roundedUp = (amount: number, currency: string): Money =>
  Money.of(amount, currency).roundedUpToCent();

// The share of a config's observed run prices that a calibration's ceiling pays for each run: one run in ten may cost more.
const RUN_PRICE_QUANTILE = 0.9;

// What runs of a config cost: their mean, and the dearest run but the top tenth, by nearest rank.
export interface RunPrices {
  readonly perRun: Money;
  readonly p90: Money;
}

export const runPricesOf = (
  costs: readonly Money[],
  currency: string,
): RunPrices | null => {
  const priced = costs
    .filter((each) => each.currency === currency)
    .sort((one, other) => one.amount - other.amount);
  const spent = priced.reduce(
    (sum, each) => sum.plus(each),
    Money.none(currency),
  );
  const p90 = itemAt(priced, Math.ceil(RUN_PRICE_QUANTILE * priced.length) - 1);

  return p90 && spent.amount > 0
    ? { perRun: spent.scaled(1, priced.length), p90 }
    : null;
};

// Older replays may predate a price change, and one cut short may have run only its cheap runs.
const observedRunPrices = (
  liveReplays: readonly Replay[],
  currency: string,
): RunPrices | null => {
  const pricedIn = (replay: Replay): Money[] =>
    replay.entries.flatMap((each) =>
      each.totalCost?.currency === currency ? [each.totalCost] : [],
    );
  const priced = [...liveReplays]
    .sort((one, other) => other.startedAt.getTime() - one.startedAt.getTime())
    .filter((each) => pricedIn(each).length > 0);
  const newest =
    priced.find((each) => each.current === 'finished') ?? firstOf(priced);

  return newest === undefined ? null : runPricesOf(pricedIn(newest), currency);
};

export const observedCostPerRun = (
  liveReplays: readonly Replay[],
  currency: string,
): Money | null => observedRunPrices(liveReplays, currency)?.perRun ?? null;

// The replays of one config, by the candidates they replayed.
export const replaysOfConfig = (
  replays: readonly Replay[],
  candidates: readonly Pick<Candidate, 'id' | 'fingerprint'>[],
  config: StationFingerprint,
): readonly Replay[] =>
  replays.filter((replay) =>
    candidates.some(
      (each) =>
        each.id.equals(replay.candidateId) && each.fingerprint.equals(config),
    ),
  );

export const liveRunPricesOf = (
  replays: readonly Replay[],
  candidates: readonly Pick<Candidate, 'id' | 'fingerprint'>[],
  live: StationFingerprint,
  currency: string,
): RunPrices | null =>
  observedRunPrices(replaysOfConfig(replays, candidates, live), currency);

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
      // The dearest run of the ones it was priced from, but the top tenth: what a calibration sizes its ceiling by.
      readonly p90: Money;
      readonly from: PricedFrom;
      // A judging session of the station's judge, from the newest replay of the live config it judged; null until one has.
      readonly judging: Money | null;
    }
  | { readonly kind: 'unpriced' }
  | {
      readonly kind: 'awaiting-live-runs';
      readonly runs: number;
      readonly needed: number;
    };

// What a run of the live config costs, only from runs of that config: its newest priced replay, else its own live runs.
export const configPriceOf = (
  replayed: RunPrices | null,
  live: LiveRunsOfConfig,
  currency: string,
  judging: Money | null = null,
): ConfigPrice => {
  if (replayed) {
    return { kind: 'priced', ...replayed, from: 'replay', judging };
  }
  if (live.onConfig < MIN_LIVE_RUNS_OF_CONFIG && live.onOtherConfigs > 0) {
    return {
      kind: 'awaiting-live-runs',
      runs: live.onConfig,
      needed: MIN_LIVE_RUNS_OF_CONFIG,
    };
  }

  const prices = runPricesOf(live.latestCosts, currency);

  return prices
    ? { kind: 'priced', ...prices, from: 'live-runs', judging }
    : { kind: 'unpriced' };
};

// The live runs a new live config has had, while too few ended to price the calibration a search's seed starts with; a seed that prices none waits for none.
export const liveRunsAwaitedOf = (
  seedPriced: boolean,
  price: ConfigPrice | null,
): { readonly runs: number; readonly needed: number } | null =>
  seedPriced && price?.kind === 'awaiting-live-runs'
    ? { runs: price.runs, needed: price.needed }
    : null;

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
  // Whether it pays is told in money; how much it would need, a ratio, below.
  const seedFullCost = perRun
    .scaled(split.runs * budget.seedRepeats, 1)
    .plus(shares.oracle);
  const seedLeastCost = perRun.scaledUp(
    tasks * split.runs,
    split.searched.length,
  );
  const fixedCost = budget
    .comparisonCost(perRun, tasks)
    .plus(
      budget.comparisonCost(
        perRun,
        Math.min(MIN_PAIRED_TASKS, split.heldOut.length),
      ),
    );
  const seedSpendCost = seedFullCost.isWithin(shares.seedReplay)
    ? seedFullCost
    : shares.seedReplay;

  if (
    seedLeastCost.isWithin(shares.seedReplay) &&
    seedSpendCost.plus(fixedCost).plus(shares.agentRun).isWithin(ceiling)
  ) {
    return null;
  }

  const seedFull = seedFullCost.amount;
  const seedLeast = seedLeastCost.amount;
  const seedShare = shares.seedReplay.amount;
  const fixed = fixedCost.amount;
  const agentRun = shares.agentRun.amount;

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

// A calibration's runs at the p90 price: its paired runs, plus the runs still in flight when spend meets the ceiling, which are never more than it pairs.
export const calibrationCost = (
  price: Pick<Extract<ConfigPrice, { readonly kind: 'priced' }>, 'p90'>,
  minTasks: number,
  runsAtOnce: number,
): Money =>
  price.p90
    .scaledUp(
      PAIRED_REPEATS * minTasks +
        Math.min(runsAtOnce, PAIRED_REPEATS * minTasks),
      1,
    )
    .roundedUpToCent();

// A calibration a person starts replays outside a search, as many runs at once as a team's replays.
export const calibrationStartCost = (
  price: Pick<Extract<ConfigPrice, { readonly kind: 'priced' }>, 'p90'>,
  minTasks: number,
): Money => calibrationCost(price, minTasks, REPLAY_RUNS_AT_ONCE);

// Judging a calibration's runs, each twice, which comes on top of the ceiling its runs spend from.
export const calibrationJudging = (
  perSession: Money | null,
  minTasks: number,
): Money | null =>
  perSession &&
  judgingCost(perSession, PAIRED_REPEATS * minTasks * CALIBRATION_JUDGINGS);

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
  const cost = calibrationCost(price, minTasks, budget.concurrency);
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

// The seed replays a pattern's tasks in pairs first, to tell whether the live config shows it.
const PATTERN_PAIR = 2;

export const patternSeedRuns = (tasks: number, seedRepeats: number): number =>
  tasks * Math.min(PATTERN_PAIR, seedRepeats);

// Judging the pattern's pairs, once each, and once more when the seed calibrates the station; it comes on top of the ceiling.
export const patternSeedJudging = (
  perSession: Money | null,
  runs: number,
  calibrates: boolean,
): Money | null =>
  perSession &&
  judgingCost(perSession, runs * (calibrates ? CALIBRATION_JUDGINGS : 1));

const RAISES = 5;

const patternShortOnce = (
  budget: SearchBudget,
  split: HeldOutSplit,
  calibrates: boolean,
  cost: Money,
): Money | null => {
  const { seedReplay } = budget.splitCeiling(split, calibrates);
  const { ceiling } = budget;

  return cost.isWithin(seedReplay)
    ? null
    : roundedUp(
        (ceiling.amount * cost.amount) / Math.max(seedReplay.amount, 0.01),
        ceiling.currency,
      );
};

// The search ceiling whose seed share pays for the pattern's pairs, when this one's does not, read again at the raised ceiling.
export const patternCeilingNeeded = (
  budget: SearchBudget,
  split: HeldOutSplit,
  calibrates: boolean,
  cost: Money,
): Money | null => {
  let needed = patternShortOnce(budget, split, calibrates, cost);

  for (
    let raise = 0;
    needed !== null && raise < RAISES && needed.amount <= MAX_CEILING;
    raise += 1
  ) {
    const raised = budget.withCeiling(needed);
    const more = raised.affords(split, calibrates)
      ? patternShortOnce(raised, split, calibrates, cost)
      : null;

    if (more === null || more.isWithin(needed)) {
      break;
    }

    needed = more;
  }

  return needed;
};

// Everything a search pays for before it can pick: a calibration first when it calibrates, the pattern's pairs, and comparing a change on enough tasks.
export interface SearchShortfall {
  readonly perRun: Money;
  readonly pricedFrom: PricedFrom;
  readonly needed: Money;
  readonly ceiling: Money;
  readonly comparedTasks: number;
  readonly calibratedTasks: number | null;
  readonly patternTasks: number;
  // Judging the runs that ceiling pays for, on top of it; null until the station's judge is priced.
  readonly judging: Money | null;
}

// Judging a search's runs once each, and its calibration's runs a second time.
const searchJudging = (
  price: Extract<ConfigPrice, { readonly kind: 'priced' }>,
  needed: Money,
  calibrationTasks: number | null,
): Money | null =>
  price.judging &&
  judgingCost(
    price.judging,
    runsPaidBy(needed, price.perRun) +
      (calibrationTasks ?? 0) * PAIRED_REPEATS * (CALIBRATION_JUDGINGS - 1),
  );

// One figure that covers every part, so that a person raises the ceiling once. Each part's need is read again at the raised ceiling, as the shares of a ceiling are not all linear in it.
export const searchShortfall = (input: {
  readonly budget: SearchBudget;
  readonly split: HeldOutSplit;
  readonly calibrates: boolean;
  readonly price: ConfigPrice | null;
  readonly calibrationTasks: number | null;
  readonly patternTasks: number;
}): SearchShortfall | null => {
  const { budget, split, calibrates, price, calibrationTasks } = input;

  if (price?.kind !== 'priced') {
    return null;
  }

  const patternCost = price.perRun.scaled(
    patternSeedRuns(input.patternTasks, budget.seedRepeats),
    1,
  );
  const needs = (at: SearchBudget, withPattern: boolean): Money[] => {
    if (!at.affords(split, calibrates)) {
      return [];
    }

    const pattern =
      withPattern && input.patternTasks > 0
        ? patternCeilingNeeded(at, split, calibrates, patternCost)
        : null;

    return [
      comparableShortfall(at, split, calibrates, price)?.needed ?? null,
      calibrationTasks === null
        ? null
        : (calibrationShortfall(at, split, price, calibrationTasks)?.needed ??
          null),
      pattern,
    ].filter((each): each is Money => each !== null);
  };
  const most = (amounts: readonly Money[], floor: Money): Money =>
    amounts.reduce((top, each) => (top.isWithin(each) ? each : top), floor);

  // The pattern's pairs alone refuse a search apart, as pattern-unaffordable.
  const first = needs(budget, false);

  if (first.length === 0) {
    return null;
  }

  let needed = most([...first, ...needs(budget, true)], budget.ceiling);

  for (
    let raise = 0;
    raise < RAISES && needed.amount <= MAX_CEILING;
    raise += 1
  ) {
    const more = needs(budget.withCeiling(needed), true);

    if (more.length === 0) {
      break;
    }

    needed = most(more, needed);
  }

  return {
    perRun: price.perRun,
    pricedFrom: price.from,
    needed,
    ceiling: budget.ceiling,
    comparedTasks: Math.min(MIN_PAIRED_TASKS, split.searched.length),
    calibratedTasks: calibrationTasks,
    patternTasks: input.patternTasks,
    judging: searchJudging(price, needed, calibrationTasks),
  };
};
