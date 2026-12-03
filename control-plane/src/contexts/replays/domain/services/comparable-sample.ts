import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

export interface CeilingShortfall {
  readonly perRun: Money;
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

// The seed replays every task of the set in turn, so reaching enough searched tasks takes a share of held-out ones too; a capped seed spends its whole share. What is left must pay for one candidate, priced like the live config, on as many tasks as the gate needs, and for holding it out on as many.
export const comparableShortfall = (
  budget: SearchBudget,
  split: HeldOutSplit,
  calibrates: boolean,
  perRun: Money | null,
): CeilingShortfall | null => {
  if (!perRun || split.searched.length === 0) {
    return null;
  }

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
    perRun,
    needed: roundedUp(
      Math.max(forSeed, Math.min(capped, uncapped)),
      ceiling.currency,
    ),
    ceiling,
    tasks,
  };
};
