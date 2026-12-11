import {
  type ConfigPrice,
  calibrationStartNeed,
  plannedSearchRuns,
  searchShortfall,
} from '@replays/domain/services/comparable-sample';
import {
  calibrationJudgingsOf,
  judgingCost,
} from '@replays/domain/services/judging-price';
import { checkCostOf } from '@replays/domain/services/replay-check-plan';
import type { CanaryMonth } from '@replays/domain/value-objects/canary-month';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money, wholeCeilingOf } from '@replays/domain/value-objects/money.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { withRunHeadroom } from '@replays/domain/value-objects/run-headroom';
import type { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { SIZED_SEARCH_MONTH } from '@shared-kernel/domain/sized-search-month';

type Priced = Extract<ConfigPrice, { readonly kind: 'priced' }>;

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

// Every run a search plans, the seed's at the live config's observed price and its candidates' with room for dearer runs, as readiness prices them, with the agent's share beside them, and judging them, the seed's twice when it calibrates.
const plannedSearchCost = (
  budget: SearchBudget,
  split: HeldOutSplit,
  calibrates: boolean,
  price: Priced,
): Money => {
  const runs = plannedSearchRuns(budget, split);
  const seedRuns = split.runs * budget.seedRepeats;
  const replays = price.perRun
    .scaledUp(seedRuns, 1)
    .plus(withRunHeadroom(price.perRun, runs - seedRuns));
  const withAgent = budget.runCeilingFor(replays);
  const judging =
    price.judging &&
    judgingCost(
      price.judging,
      runs +
        (calibrates
          ? calibrationJudgingsOf(seedRuns, split.runs) - seedRuns
          : 0),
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
 * The most a line's canary proposals and canaries may commit in a month: the
 * canary month it writes, or, left out, what they need, up to the line's
 * search month. A canary-aimed search and the canaries it proposes are
 * counted in the canary month as they commit, so the sized one grows with
 * them.
 */
export const canaryMonthCeilingOf = (
  month: CanaryMonth,
  searchMonth: Money,
): Money => (month.kind === 'written' ? month.ceiling : searchMonth);

// What one search may take of the month it draws from, before the line's live spend sizes a left-out search month.
const monthFor = (
  policy: Pick<SearchPolicy, 'monthlyCeiling' | 'canaryMonth' | 'currency'>,
  provesOnCanary: boolean,
): Money => {
  const searchMonth =
    policy.monthlyCeiling ??
    Money.of(SIZED_SEARCH_MONTH.least, policy.currency);

  return provesOnCanary
    ? canaryMonthCeilingOf(policy.canaryMonth, searchMonth)
    : searchMonth;
};

/**
 * The budget a search starts with: the ceiling the line or station writes, or,
 * left out, the ceiling its plan needs within what one search may take of
 * the month it draws from. Unpriced, a left-out ceiling stays the one it was
 * asked with.
 */
export const searchBudgetOf = (
  policy: Pick<
    SearchPolicy,
    'ceilingSized' | 'monthlyCeiling' | 'canaryMonth' | 'currency'
  >,
  input: SearchNeedInput & { readonly provesOnCanary: boolean },
): SearchBudget => {
  const need = policy.ceilingSized ? searchNeedOf(input) : null;

  if (!need) {
    return input.budget;
  }

  const sized = wholeCeilingOf(need);
  const month = monthFor(policy, input.provesOnCanary);

  return input.budget.withCeiling(
    sized.sameCurrencyAs(month) && !sized.isWithin(month) ? month : sized,
  );
};

/**
 * The ceiling a calibration replays under: the line's replay_check ceiling,
 * or, left out, its runs at the p90 price and judging each twice. Unpriced,
 * a left-out ceiling stays the one Spotlight checks before sizing.
 */
export const calibrationCeilingOf = (
  threshold: ReplayThreshold,
  price: ConfigPrice | null,
  minTasks: number,
): Money =>
  threshold.ceilingSized && price?.kind === 'priced'
    ? wholeCeilingOf(calibrationStartNeed(price, minTasks))
    : threshold.ceiling;

/**
 * The threshold a replay check starts with: the line's replay_check ceiling,
 * or, left out, every task it replays with room for dearer runs and judging
 * them inside it. Unpriced, or with nothing to replay, it stays as it is.
 */
export const checkThresholdOf = (
  threshold: ReplayThreshold,
  plan: {
    readonly price: ConfigPrice | null;
    readonly tasks: number;
    readonly repeats: number;
    readonly baselineRepeats: number | null;
  },
): ReplayThreshold => {
  const { price } = plan;

  if (
    !threshold.ceilingSized ||
    plan.tasks === 0 ||
    price?.kind !== 'priced' ||
    !price.perRun.sameCurrencyAs(threshold.ceiling)
  ) {
    return threshold;
  }

  return threshold.sizedTo(
    wholeCeilingOf(
      checkCostOf({
        perRun: price.perRun,
        perSession: price.judging,
        runs: plan.tasks * (plan.repeats + (plan.baselineRepeats ?? 0)),
      }),
    ),
  );
};
