import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import {
  calibrationJudgingsOf,
  type JudgePrice,
  judgingCost,
  judgingPartOf,
  judgingShareOf,
} from '@replays/domain/services/judging-price';
import type { CalibrationOriginals } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { MAX_CEILING, Money } from '@replays/domain/value-objects/money.vo';
import { PAIRED_REPEATS } from '@replays/domain/value-objects/replay-repeats';
import type { ReplaySetEntry } from '@replays/domain/value-objects/replay-set-entry.vo';
import { plannedRunsCost } from '@replays/domain/value-objects/run-headroom';
import type { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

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

// The priced runs that price a replay as surely as one that finished.
const TRUSTED_PRICED_RUNS = 10;

// What a replay's runs cost, and when it started.
export interface ReplayedRunPrices extends RunPrices {
  readonly at: Date;
}

// The newest replay that finished or priced enough runs prices the config: one cut short early may have run only its cheap runs, and an older one ran before what the runner does changed (R11-P3-16).
const observedRunPrices = (
  liveReplays: readonly Replay[],
  currency: string,
): ReplayedRunPrices | null => {
  const pricedIn = (replay: Replay): Money[] =>
    replay.entries.flatMap((each) =>
      each.totalCost?.currency === currency ? [each.totalCost] : [],
    );
  const priced = [...liveReplays]
    .sort((one, other) => other.startedAt.getTime() - one.startedAt.getTime())
    .filter((each) => pricedIn(each).length > 0);
  const newest =
    priced.find(
      (each) =>
        each.current === 'finished' ||
        pricedIn(each).length >= TRUSTED_PRICED_RUNS,
    ) ?? firstOf(priced);
  const prices = newest && runPricesOf(pricedIn(newest), currency);

  return newest && prices ? { ...prices, at: newest.startedAt } : null;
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
): ReplayedRunPrices | null =>
  observedRunPrices(replaysOfConfig(replays, candidates, live), currency);

// The live runs of its own a config needs before it is priced, when the station ran another config before it.
export const MIN_LIVE_RUNS_OF_CONFIG = 3;

// The latest priced live runs a config's price averages.
export const PRICED_LIVE_RUNS = 20;

export interface LiveRunsOfConfig {
  readonly onConfig: number;
  readonly onOtherConfigs: number;
  readonly latestCosts: readonly Money[];
  // When the newest of those ended; null without any.
  readonly newestAt: Date | null;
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
      // What such a session costs on average, which an estimate expects rather than plans for; the planned price where unread.
      readonly judgingMean?: Money | null;
    }
  | { readonly kind: 'unpriced' }
  | {
      readonly kind: 'awaiting-live-runs';
      readonly runs: number;
      readonly needed: number;
    };

// What a run of the live config costs, only from runs of that config: its newest priced replay, or its own live runs where they ended since that replay started and cost more (R11-P3-16).
export const configPriceOf = (
  replayed: ReplayedRunPrices | null,
  live: LiveRunsOfConfig,
  currency: string,
  judgePrice: JudgePrice | null = null,
): ConfigPrice => {
  const judging = judgePrice?.perSession ?? null;
  // Only a read mean is carried; unread, an estimate expects the planned price.
  const judgingMean = judgePrice ? { judgingMean: judgePrice.mean } : {};
  const lived =
    live.onConfig >= MIN_LIVE_RUNS_OF_CONFIG || live.onOtherConfigs === 0
      ? runPricesOf(live.latestCosts, currency)
      : null;
  const liveIsNewer =
    lived !== null &&
    live.newestAt !== null &&
    (replayed === null || live.newestAt > replayed.at);

  // Newer live runs replace an older replay's price only where they cost more: replays now cost more than the live runs they replay, so a cheaper live price would plan the next calibration short again.
  const replayIsDearer =
    replayed !== null &&
    (lived === null ||
      !replayed.p90.sameCurrencyAs(lived.p90) ||
      !replayed.p90.isWithin(lived.p90));

  if (replayed && (!liveIsNewer || replayIsDearer)) {
    const { perRun, p90 } = replayed;

    return {
      kind: 'priced',
      perRun,
      p90,
      from: 'replay',
      judging,
      ...judgingMean,
    };
  }
  if (lived) {
    return {
      kind: 'priced',
      ...lived,
      from: 'live-runs',
      judging,
      ...judgingMean,
    };
  }
  if (live.onConfig < MIN_LIVE_RUNS_OF_CONFIG && live.onOtherConfigs > 0) {
    return {
      kind: 'awaiting-live-runs',
      runs: live.onConfig,
      needed: MIN_LIVE_RUNS_OF_CONFIG,
    };
  }

  return { kind: 'unpriced' };
};

// A seed that calibrates the station prices that calibration first, a canary-aimed one too (R10-33), unless the standard only warns.
export const seedPricesCalibration = (
  calibrates: boolean,
  standard: Pick<CalibrationStandard, 'refuses'>,
): boolean => calibrates && standard.refuses;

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

// The seed replays every task of the set in turn, so reaching enough searched tasks takes a share of held-out ones too; a capped seed spends its whole share. What is left must pay for one candidate, priced like the live config, on as many tasks as the gate needs, and for holding it out on every held-out task.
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
    .plus(budget.comparisonCost(perRun, split.heldOut.length));
  const seedSpendCost = seedFullCost.isWithin(shares.seedReplay)
    ? seedFullCost
    : shares.seedReplay;

  if (
    seedLeastCost.isWithin(shares.seedReplay) &&
    seedSpendCost
      .plus(fixedCost)
      .plus(shares.agentRun)
      .isWithin(budget.runCeiling)
  ) {
    return null;
  }

  const seedFull = seedFullCost.amount;
  const seedLeast = seedLeastCost.amount;
  const seedShare = shares.seedReplay.amount;
  const fixed = fixedCost.amount;
  const agentRun = shares.agentRun.amount;

  // Runs spend the ceiling but what it keeps for judging them, the same share at any ceiling.
  const runPart = 1 - budget.judgingShare;
  const seedPart = seedShare / ceiling.amount;
  const agentPart = agentRun / ceiling.amount;
  const capped =
    runPart - seedPart - agentPart > 0
      ? fixed / (runPart - seedPart - agentPart)
      : Number.POSITIVE_INFINITY;
  const uncapped = (seedFull + fixed) / Math.max(0.01, runPart - agentPart);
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

// Judging a calibration's runs on these tasks, each twice, and the work of each original people sent back once, which its ceiling pays for beside the runs (R10-21).
export const calibrationJudging = (
  perSession: Money | null,
  tasks: number,
): Money | null =>
  perSession &&
  judgingCost(perSession, calibrationJudgingsOf(PAIRED_REPEATS * tasks, tasks));

// What a calibration needs of its ceiling to finish: its runs and judging them.
export interface CalibrationNeed {
  readonly runs: Money;
  // Null until the station's judge is priced.
  readonly judging: Money | null;
  readonly total: Money;
  // What it costs on average, its runs and sessions at their mean price: a written ceiling below this one refuses it, as it would pause short of a reading most of the time.
  readonly expected: Money;
  // The judging part of that, null until the judge is priced.
  readonly expectedJudging: Money | null;
}

/**
 * What a calibration needs to replay every task it plans twice and judge all
 * of it: its runs at the price every sized ceiling plans runs at, and judging
 * them at the team's judge's price (R11-P1-83). A calibration that stops at
 * its ceiling reads nothing, so it is never planned short.
 */
export const calibrationNeedOf = (
  price: Pick<
    Extract<ConfigPrice, { readonly kind: 'priced' }>,
    'perRun' | 'p90' | 'judging' | 'judgingMean'
  >,
  tasks: number,
): CalibrationNeed => {
  const runs = plannedRunsCost(price, PAIRED_REPEATS * tasks).roundedUpToCent();
  const judging = calibrationJudging(price.judging, tasks);
  const expectedRuns = price.perRun
    .scaledUp(PAIRED_REPEATS * tasks, 1)
    .roundedUpToCent();
  const meanJudging = calibrationJudging(
    price.judgingMean ?? price.judging,
    tasks,
  );
  const expectedJudging = meanJudging?.sameCurrencyAs(expectedRuns)
    ? meanJudging
    : null;

  return {
    runs,
    judging: judging?.sameCurrencyAs(runs) ? judging : null,
    total: judging?.sameCurrencyAs(runs) ? runs.plus(judging) : runs,
    expected: expectedJudging
      ? expectedRuns.plus(expectedJudging)
      : expectedRuns,
    expectedJudging,
  };
};

// What a calibration a person starts needs of its ceiling: its runs and judging them (R10-21).
export const calibrationStartNeed = (
  price: Pick<
    Extract<ConfigPrice, { readonly kind: 'priced' }>,
    'perRun' | 'p90' | 'judging'
  >,
  tasks: number,
): Money => calibrationNeedOf(price, tasks).total;

// The part of a replay's ceiling kept for judging each of its runs that many times, priced like the live config (R10-21); none until a run is priced.
export const replayJudgingPart = (
  ceiling: Money,
  price: ConfigPrice | null,
  judgings: number,
): Money =>
  price?.kind === 'priced'
    ? judgingPartOf(
        ceiling,
        judgingShareOf({
          perRun: price.perRun,
          perSession: price.judging,
          sessionsPerRun: judgings,
        }),
      )
    : Money.none(ceiling.currency);

// The part of a calibration's ceiling kept for judging its runs, each twice, and the work of each original people sent back once.
export const calibrationJudgingPart = (
  ceiling: Money,
  price: ConfigPrice | null,
): Money =>
  replayJudgingPart(
    ceiling,
    price,
    calibrationJudgingsOf(PAIRED_REPEATS, 1) / PAIRED_REPEATS,
  );

// The runs a search plans: the seed's, every candidate's on the searched tasks, and holding out the candidates of one iteration.
export const plannedSearchRuns = (
  budget: SearchBudget,
  split: HeldOutSplit,
): number =>
  split.runs * budget.seedRepeats +
  budget.iterations *
    budget.perIteration *
    split.searched.length *
    budget.repeats +
  budget.perIteration * split.heldOut.length * budget.repeats;

/**
 * The budget a search starts with: its ceiling pays for its runs and for
 * judging them (R10-21), so it keeps the part judging takes, priced by the
 * live config's observed run price, the one its plan forecasts runs by until
 * the seed measures one (R10-24). Each run is judged once, the seed's a
 * second time when it calibrates, and every run claimMarks more times when the
 * search has the judge mark its pattern's claim (R11-P1-78). Unpriced, it
 * keeps nothing, and judging is only caught as it is spent.
 */
export const judgedSearchBudget = (
  budget: SearchBudget,
  split: HeldOutSplit,
  calibrates: boolean,
  price: ConfigPrice | null,
  claimMarks: number,
): SearchBudget => {
  if (price?.kind !== 'priced') {
    return budget;
  }

  const runs = plannedSearchRuns(budget, split);
  const seedRuns = split.runs * budget.seedRepeats;
  const sessionsPerRun =
    runs > 0
      ? 1 +
        claimMarks +
        (calibrates
          ? (calibrationJudgingsOf(seedRuns, split.runs) - seedRuns) / runs
          : 0)
      : 1 + claimMarks;

  return budget.keepingForJudging(
    judgingPartOf(
      budget.ceiling,
      judgingShareOf({
        perRun: price.perRun,
        perSession: price.judging,
        sessionsPerRun,
        unjudged: budget.unjudgedShare,
      }),
    ),
  );
};

// The seed of a calibrating search, of a budget that affords the split, must replay its tasks up to the calibration's within what it may take for it, or it ends uncalibrated after spending it.
export const calibrationShortfall = (
  budget: SearchBudget,
  split: HeldOutSplit,
  price: ConfigPrice | null,
  tasks: number,
): CeilingShortfall | null => {
  if (price?.kind !== 'priced') {
    return null;
  }

  const { perRun } = price;
  const cost = calibrationCost(price, tasks, budget.concurrency);
  const { seedCalibration } = budget.splitCeiling(split, true);
  const { ceiling } = budget;

  if (cost.isWithin(seedCalibration)) {
    return null;
  }

  return {
    purpose: 'calibration',
    perRun,
    pricedFrom: price.from,
    needed: roundedUp(
      (ceiling.amount * cost.amount) / seedCalibration.amount,
      ceiling.currency,
    ),
    ceiling,
    tasks,
  };
};

// The tasks a calibrating seed replays, in its order, until it reached the calibration's fewest tasks of first runs people decided; null when it never does.
export const seedCalibrationTasks = (
  order: readonly TaskId[],
  entries: readonly Pick<ReplaySetEntry, 'runId' | 'taskId'>[],
  {
    uncorrected,
    sentBack,
  }: Pick<CalibrationOriginals, 'uncorrected' | 'sentBack'>,
  minTasks: number,
): number | null => {
  const decided = new Set(
    entries
      .filter(
        (each) =>
          uncorrected.has(each.runId.value) || sentBack.has(each.runId.value),
      )
      .map((each) => each.taskId.value),
  );
  let read = 0;

  for (const [place, task] of order.entries()) {
    read += decided.has(task.value) ? 1 : 0;

    if (read >= minTasks) {
      return place + 1;
    }
  }

  return null;
};

// What the runs a replay priced so far cost, as a calibration sizes by, and how many it priced.
export interface PricedRuns extends RunPrices {
  readonly runs: number;
}

export const replayRunPricesOf = (
  replay: { readonly entries: readonly { readonly totalCost: Money | null }[] },
  currency: string,
): PricedRuns | null => {
  const costs = replay.entries.flatMap((each) =>
    each.totalCost?.currency === currency ? [each.totalCost] : [],
  );
  const prices = runPricesOf(costs, currency);

  return prices && { ...prices, runs: costs.length };
};

// The seed replays a pattern's tasks in pairs first, to tell whether the live config shows it.
const PATTERN_PAIR = 2;

export const patternSeedRuns = (tasks: number, seedRepeats: number): number =>
  tasks * Math.min(PATTERN_PAIR, seedRepeats);

// Judging the pattern's pairs, once each, and as a calibration judges them when the seed calibrates the station, with each mark of the claim on every pair; the search ceiling pays for it beside the seed's share (R10-21).
export const patternSeedJudging = (
  perSession: Money | null,
  runs: number,
  calibrates: boolean,
  tasks: number,
  claimMarks: number,
): Money | null =>
  perSession &&
  judgingCost(
    perSession,
    (calibrates ? calibrationJudgingsOf(runs, tasks) : runs) +
      runs * claimMarks,
  );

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
  // The part of that ceiling kept for judging the runs it pays for; null until the station's judge is priced.
  readonly judging: Money | null;
}

// The part of the ceiling a search needs that it keeps for judging its runs (R10-21); null until the station's judge is priced.
const searchJudging = (
  price: Extract<ConfigPrice, { readonly kind: 'priced' }>,
  budget: SearchBudget,
  needed: Money,
): Money | null => price.judging && judgingPartOf(needed, budget.judgingShare);

export interface SearchShortfallInput {
  readonly budget: SearchBudget;
  readonly split: HeldOutSplit;
  readonly calibrates: boolean;
  readonly price: ConfigPrice | null;
  readonly calibrationTasks: number | null;
  readonly patternTasks: number;
  // The marks of the pattern's claim the judge makes on every run beside judging it.
  readonly claimMarks: number;
}

// One figure that covers every part. Each part's need is read again at the raised ceiling, as the shares of a ceiling are not all linear in it; the share kept for judging is the one of the ceiling as it is, so the figure can be some cents short.
export const shortfallAtItsShare = (
  input: SearchShortfallInput,
): SearchShortfall | null => {
  const { split, calibrates, price, calibrationTasks } = input;

  if (price?.kind !== 'priced') {
    return null;
  }

  // The ceiling pays for the runs and for judging them (R10-21).
  const budget = judgedSearchBudget(
    input.budget,
    split,
    calibrates,
    price,
    input.claimMarks,
  );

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
    judging: searchJudging(price, budget, needed),
  };
};

const READINGS = 20;

// The ceiling to name from the first one found: raised until neededAt, which answers as the next start would under it, asks for no more. When the readings do not settle, or ask for nothing higher, it goes on by whole amounts, so a ceiling a person can set is never named while it is known to be too low.
export const ceilingThatSuffices = (
  first: Money,
  neededAt: (ceiling: Money) => Money | null,
): Money => {
  let named = first;

  for (let reading = 0; named.amount <= MAX_CEILING; reading += 1) {
    const needed = neededAt(named);

    if (needed === null) {
      break;
    }

    named =
      reading < READINGS && !needed.isWithin(named)
        ? needed
        : Money.of(Math.floor(named.amount) + 1, named.currency);
  }

  return named;
};

type PatternCeilingInput = Pick<
  SearchShortfallInput,
  'budget' | 'split' | 'calibrates' | 'price' | 'claimMarks'
> & { readonly cost: Money };

// What the pattern's pairs need of a ceiling, read as a start under it would, its share for judging included.
const patternNeededAt = (
  { budget, split, calibrates, price, claimMarks, cost }: PatternCeilingInput,
  ceiling: Money,
): Money | null =>
  patternCeilingNeeded(
    judgedSearchBudget(
      budget.withCeiling(ceiling),
      split,
      calibrates,
      price,
      claimMarks,
    ),
    split,
    calibrates,
    cost,
  );

// The ceiling a search needs, so that a person raises it once: read as the next start would read it, its share for judging included, and enough for the pattern's pairs too.
export const searchShortfall = (
  input: SearchShortfallInput,
): SearchShortfall | null => {
  const { budget, split, calibrates, price, patternTasks, claimMarks } = input;
  const short = shortfallAtItsShare(input);

  if (short === null) {
    return null;
  }

  const cost = short.perRun.scaled(
    patternSeedRuns(patternTasks, budget.seedRepeats),
    1,
  );
  const needed = ceilingThatSuffices(
    short.needed,
    (ceiling) =>
      shortfallAtItsShare({ ...input, budget: budget.withCeiling(ceiling) })
        ?.needed ??
      (patternTasks > 0 ? patternNeededAt({ ...input, cost }, ceiling) : null),
  );
  // No ceiling can be set past the most, so a larger need is read at that.
  const raised = judgedSearchBudget(
    budget.withCeiling(
      needed.amount > MAX_CEILING
        ? Money.ceiling(MAX_CEILING, needed.currency)
        : needed,
    ),
    split,
    calibrates,
    price,
    claimMarks,
  );

  return {
    ...short,
    needed,
    judging: short.judging && judgingPartOf(needed, raised.judgingShare),
  };
};

// The ceiling a search needs whose first calibration cannot pay for the pattern's pairs, read the same way; null when it can.
export const patternSearchCeiling = (
  input: PatternCeilingInput,
): Money | null => {
  const first = patternCeilingNeeded(
    input.budget,
    input.split,
    input.calibrates,
    input.cost,
  );

  return (
    first &&
    ceilingThatSuffices(first, (ceiling) => patternNeededAt(input, ceiling))
  );
};
