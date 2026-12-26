import {
  type ConfigPrice,
  calibrationJudgingPart,
  calibrationNeedOf,
  plannedSearchRuns,
  shortfallAtItsShare,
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
  // The marks of the pattern's claim the judge makes on every run beside judging it.
  readonly claimMarks: number;
}

// Every run a search plans, the seed's at the live config's observed price and its candidates' with room for dearer runs, as readiness prices them, with the agent's share beside them, and judging them, the seed's twice when it calibrates, and each mark of the pattern's claim on every one (R11-P1-78).
const plannedSearchCost = (
  budget: SearchBudget,
  split: HeldOutSplit,
  calibrates: boolean,
  price: Priced,
  claimMarks: number,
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
      runs * (1 + claimMarks) +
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
    input.claimMarks,
  );
  const sized = input.budget.withCeiling(wholeCeilingOf(planned));
  const short = sized.affords(input.split, input.calibrates)
    ? shortfallAtItsShare({ ...input, budget: sized })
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

// The most of its month one search's sized ceiling plans by default, so a month always holds a second search.
const SEARCH_SHARE_OF_MONTH = 0.5;

// The month a search draws from: its ceiling, and what is left of it.
export interface SearchMonthLeft {
  readonly ceiling: Money;
  readonly left: Money;
  // What the month committed, which can pass its ceiling once left is none; read as the ceiling less what is left when not given.
  readonly committed?: Money;
  // What is left once the second judgings under way have their verdicts; the same when not given.
  readonly onceJudged?: Money;
}

export type SizedSearch =
  | { readonly kind: 'fits'; readonly budget: SearchBudget }
  // Its smallest plan fits the month, once the month has that much left.
  | {
      readonly kind: 'over-month';
      readonly budget: SearchBudget;
      readonly least: Money;
    }
  // Its smallest plan needs more than the whole month.
  | {
      readonly kind: 'beyond-month';
      readonly budget: SearchBudget;
      readonly least: Money;
    };

const fittingIn = (budget: SearchBudget, month: SearchMonthLeft): SizedSearch =>
  budget.ceiling.isWithin(month.left)
    ? { kind: 'fits', budget }
    : {
        kind: budget.ceiling.isWithin(month.ceiling)
          ? 'over-month'
          : 'beyond-month',
        budget,
        least: budget.ceiling,
      };

// The plans a search may shrink to, largest first: fewer iterations, then at one iteration one candidate fewer at a time.
const smallerPlansOf = (budget: SearchBudget): readonly SearchBudget[] => [
  ...Array.from({ length: budget.iterations }, (_, index) =>
    budget.withIterations(budget.iterations - index),
  ),
  ...Array.from({ length: budget.perIteration - 1 }, (_, index) =>
    budget.withIterations(1).withPerIteration(budget.perIteration - 1 - index),
  ),
];

// The written ceiling, or, left out, the plan's need, with fewer iterations, then fewer candidates, to fit half the month and what is left.
export const searchBudgetOf = (
  policy: Pick<SearchPolicy, 'ceilingSized'>,
  input: SearchNeedInput & { readonly month: SearchMonthLeft },
): SizedSearch => {
  const { month } = input;
  const needOf = (budget: SearchBudget): SearchBudget | null => {
    const need = searchNeedOf({ ...input, budget });

    return need && budget.withCeiling(wholeCeilingOf(need));
  };
  const largest = policy.ceilingSized ? needOf(input.budget) : null;

  if (!largest) {
    return fittingIn(input.budget, month);
  }

  const share = Money.of(
    month.ceiling.amount * SEARCH_SHARE_OF_MONTH,
    month.ceiling.currency,
  );
  const cap = share.isWithin(month.left) ? share : month.left;

  let smallest = largest;
  let largestLeft: SearchBudget | null = null;

  for (const plan of smallerPlansOf(input.budget)) {
    smallest = needOf(plan) ?? smallest;

    if (smallest.ceiling.isWithin(cap)) {
      return { kind: 'fits', budget: smallest };
    }

    if (
      !largestLeft &&
      plan.iterations === 1 &&
      smallest.ceiling.isWithin(month.left)
    ) {
      largestLeft = smallest;
    }
  }

  // Past half the month, one iteration with as many candidates as what is left holds, not more iterations (#1364) nor fewer candidates (R11-P3-31).
  return largestLeft
    ? { kind: 'fits', budget: largestLeft }
    : fittingIn(smallest, month);
};

// The ceiling a calibration replays under, and the part of it kept for judging its runs.
export interface CalibrationCeiling {
  readonly ceiling: Money;
  readonly judgingPart: Money;
}

/**
 * The ceiling a calibration of these tasks replays under: the line's
 * replay_check ceiling, or, left out, every run it plans and judging them all
 * (R11-P1-83). Where the ceiling pays for that plan, judging keeps what it
 * plans and the runs the rest; else judging keeps its share. Unpriced, a
 * left-out ceiling stays the one Spotlight checks before sizing.
 */
export const calibrationCeilingOf = (
  threshold: ReplayThreshold,
  price: ConfigPrice | null,
  tasks: number,
): CalibrationCeiling => {
  const need =
    price?.kind === 'priced' ? calibrationNeedOf(price, tasks) : null;
  const ceiling =
    threshold.ceilingSized && need
      ? wholeCeilingOf(need.total)
      : threshold.ceiling;

  return {
    ceiling,
    judgingPart:
      need?.judging && need.total.isWithin(ceiling)
        ? need.judging
        : calibrationJudgingPart(ceiling, price),
  };
};

// How much of a sized calibration's judging the line's search month pays for now: all of it, a share while the month renews, or none.
export type CalibrationMonthShare =
  | { readonly kind: 'whole' }
  | { readonly kind: 'part'; readonly share: number }
  | {
      readonly kind: 'over-month';
      readonly needed: Money;
      readonly left: Money;
      // Whether only what second judgings hold keeps it out, so the room returns with their verdicts.
      readonly awaitsVerdicts: boolean;
    };

/**
 * What of a sized calibration the line's search month pays for. The month
 * counts its judging, not its runs (MonthSpending.calibrationJudging), so the
 * calibration takes up the share of its tasks whose judging what is left
 * holds, and pauses there until the month renews. It is refused only while
 * what is left holds no task's judging, or while even a whole month cannot
 * hold the judging it expects. A ceiling the line writes is its own.
 */
export const calibrationMonthShareOf = (
  threshold: Pick<ReplayThreshold, 'ceilingSized'>,
  judging: { readonly planned: Money; readonly expected: Money } | null,
  tasks: number,
  month: SearchMonthLeft | null,
): CalibrationMonthShare => {
  if (
    !threshold.ceilingSized ||
    !judging ||
    !month ||
    !judging.planned.sameCurrencyAs(month.left) ||
    judging.planned.isWithin(month.left)
  ) {
    return { kind: 'whole' };
  }

  const oneTask = judging.planned.scaledUp(1, Math.max(1, tasks));
  const startsOn = (left: Money): boolean =>
    judging.planned.isWithin(left) ||
    (judging.expected.isWithin(month.ceiling) && oneTask.isWithin(left));

  return startsOn(month.left)
    ? { kind: 'part', share: month.left.amount / judging.planned.amount }
    : {
        kind: 'over-month',
        needed: judging.planned,
        left: month.left,
        awaitsVerdicts: startsOn(month.onceJudged ?? month.left),
      };
};

/**
 * The ceiling a sized calibration replays under when the month pays for a
 * share of what it has left: what it spent, and that share of the runs and
 * judging left, judging kept to the share the month holds.
 */
export const calibrationShareCeilingOf = (
  spent: { readonly total: Money; readonly judging: Money },
  rest: { readonly runs: Money; readonly judging: Money },
  share: number,
): CalibrationCeiling => {
  const part = (of: Money): Money =>
    Money.of(Math.floor(of.amount * share * 100) / 100, of.currency);
  const judging = part(rest.judging);

  return {
    ceiling: wholeCeilingOf(spent.total.plus(part(rest.runs)).plus(judging)),
    judgingPart: spent.judging.plus(judging),
  };
};

/**
 * Whether judging a calibration under a sized ceiling needs more than what is
 * left of the line's search month. The month counts a calibration's judging,
 * not its runs (MonthSpending.calibrationJudging), so only the judging it
 * plans is held against it (R11-P1-83). A ceiling the line writes is its own.
 */
export const calibrationOverMonthOf = (
  threshold: Pick<ReplayThreshold, 'ceilingSized'>,
  judging: Money,
  left: Money | null,
): { readonly needed: Money; readonly left: Money } | null =>
  threshold.ceilingSized &&
  left?.sameCurrencyAs(judging) &&
  !judging.isWithin(left)
    ? { needed: judging, left }
    : null;

/**
 * The threshold a replay check starts with: the line's replay_check ceiling,
 * or, left out, every task it replays at the price every sized ceiling plans
 * runs at and judging them inside it. Unpriced, or with nothing to replay, it stays as it is.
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
        p90: price.p90,
        perSession: price.judging,
        runs: plan.tasks * (plan.repeats + (plan.baselineRepeats ?? 0)),
      }),
    ),
  );
};
