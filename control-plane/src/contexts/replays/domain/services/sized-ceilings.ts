import {
  type ConfigPrice,
  calibrationStartNeed,
  plannedSearchRuns,
  searchShortfall,
} from '@replays/domain/services/comparable-sample';
import {
  CALIBRATION_JUDGINGS,
  judgingCost,
} from '@replays/domain/services/judging-price';
import {
  checkNeedOf,
  HEADROOM,
} from '@replays/domain/services/replay-check-plan';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { MAX_CEILING, Money } from '@replays/domain/value-objects/money.vo';
import type { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';

type Priced = Extract<ConfigPrice, { readonly kind: 'priced' }>;

/**
 * A ceiling Spotlight sizes, or proposes to a person, is the need rounded up
 * to a whole amount of its currency, as a person would write it, and never
 * more than a ceiling may be.
 */
export const wholeCeilingOf = (need: Money): Money =>
  Money.ceiling(
    Math.min(MAX_CEILING, Math.max(1, Math.ceil(need.amount - 1e-9))),
    need.currency,
  );

const larger = (one: Money, other: Money | null | undefined): Money =>
  other?.sameCurrencyAs(one) && one.isWithin(other) ? other : one;

export interface SearchNeedInput {
  readonly budget: SearchBudget;
  readonly split: HeldOutSplit;
  readonly calibrates: boolean;
  readonly price: ConfigPrice | null;
  readonly calibrationTasks: number | null;
  readonly patternTasks: number;
}

// Every run a search plans, at the live config's observed price and with the agent's share beside them, and judging them, the seed's twice when it calibrates.
const plannedSearchCost = (
  budget: SearchBudget,
  split: HeldOutSplit,
  calibrates: boolean,
  price: Priced,
): Money => {
  const runs = plannedSearchRuns(budget, split);
  const seedRuns = split.runs * budget.seedRepeats;
  const replays = price.perRun.scaledUp(runs, 1);
  const withAgent = budget.runCeilingFor(replays);
  const judging =
    price.judging &&
    judgingCost(
      price.judging,
      runs + (calibrates ? seedRuns * (CALIBRATION_JUDGINGS - 1) : 0),
    );

  return (
    judging?.sameCurrencyAs(withAgent) ? withAgent.plus(judging) : withAgent
  ).roundedUpToCent();
};

/**
 * What a search's ceiling must be to pay for its plan: every run it plans and
 * judging them, and never less than what it needs before it can pick, a
 * calibration, the pattern's pairs and comparing a change on enough tasks.
 * Null until a run of the live config is priced.
 */
export const searchNeedOf = (input: SearchNeedInput): Money | null => {
  const { price } = input;

  if (price?.kind !== 'priced') {
    return null;
  }

  const planned = plannedSearchCost(
    input.budget,
    input.split,
    input.calibrates,
    price,
  );
  const sized = input.budget.withCeiling(wholeCeilingOf(planned));
  const short = sized.affords(input.split, input.calibrates)
    ? searchShortfall({ ...input, budget: sized })
    : null;

  return larger(planned, short?.needed);
};

/**
 * The budget of a search whose line leaves its ceiling out: the ceiling its
 * plan needs, within what one search may take of the month. Unpriced, it
 * keeps the ceiling it was asked with.
 */
export const sizedSearchBudget = (
  input: SearchNeedInput & { readonly month: Money },
): SearchBudget => {
  const need = searchNeedOf(input);

  if (!need) {
    return input.budget;
  }

  const sized = wholeCeilingOf(need);

  return input.budget.withCeiling(
    sized.sameCurrencyAs(input.month) && !sized.isWithin(input.month)
      ? input.month
      : sized,
  );
};

/**
 * The ceiling of a calibration whose line leaves the replay_check ceiling
 * out: its runs at the p90 price and judging each twice. Unpriced,
 * it keeps the written default.
 */
export const sizedCalibrationCeiling = (
  ceiling: Money,
  price: ConfigPrice | null,
  minTasks: number,
): Money =>
  price?.kind === 'priced'
    ? wholeCeilingOf(calibrationStartNeed(price, minTasks))
    : ceiling;

/**
 * The ceiling of a replay check whose line leaves the replay_check ceiling
 * out: every task it replays with room for dearer runs, and never less than
 * the tasks the gain test compares, with judging them inside it.
 */
export const sizedCheckCeiling = (input: {
  readonly ceiling: Money;
  readonly price: ConfigPrice | null;
  readonly tasks: number;
  readonly repeats: number;
  readonly baselineRepeats: number | null;
}): Money => {
  const { price, ceiling } = input;

  if (price?.kind !== 'priced' || !price.perRun.sameCurrencyAs(ceiling)) {
    return ceiling;
  }

  const runs = input.tasks * (input.repeats + (input.baselineRepeats ?? 0));
  const replays = price.perRun.scaledUp(HEADROOM.parts * runs, HEADROOM.of);
  const judging = price.judging && judgingCost(price.judging, runs);
  const planned = judging?.sameCurrencyAs(replays)
    ? replays.plus(judging)
    : replays;
  const least = checkNeedOf({
    ...input,
    perRun: price.perRun,
    perSession: price.judging,
  });

  return wholeCeilingOf(larger(planned, least));
};
