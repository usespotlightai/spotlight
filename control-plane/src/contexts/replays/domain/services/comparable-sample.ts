import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { FEWEST_SEARCHED_TASKS } from '@replays/domain/value-objects/held-out-split.vo';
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

// The seed replays every task of the set in turn, so reaching enough searched tasks takes a share of held-out ones too; the change, priced like the live config, then replays those tasks beside the held-out reserve.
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
  const tasks = FEWEST_SEARCHED_TASKS;
  const shares = budget.splitCeiling(split, calibrates);
  const runsPerTask = split.searched.length / Math.max(1, split.searchedTasks);
  const seed =
    (perRun.amount * tasks * runsPerTask * split.runs) / split.searched.length;
  const change = perRun.amount * tasks * runsPerTask * budget.repeats;
  const total = seed + change + shares.heldOutReserve.amount;
  const seedShare = shares.seedReplay.amount;

  if (seed <= seedShare && total <= ceiling.amount) {
    return null;
  }

  const forSeed = seedShare > 0 ? (ceiling.amount * seed) / seedShare : total;

  return {
    perRun,
    needed: roundedUp(Math.max(total, forSeed), ceiling.currency),
    ceiling,
    tasks,
  };
};
