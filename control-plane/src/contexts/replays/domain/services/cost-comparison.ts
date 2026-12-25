import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import {
  repeatsByOriginal,
  taskSuccessesOf,
} from '@replays/domain/services/replay-results';
import {
  type EntryOutcome,
  type ReplayOutcome,
  spendOf,
  spentIn,
  totalCostOf,
} from '@replays/domain/value-objects/replay-outcome.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// What a run of each config cost on the same tasks, in the one currency of both replays.
export interface CostComparison {
  readonly candidate: number;
  readonly baseline: number;
  readonly tasks: number;
}

const inMicros = (amount: number): number =>
  Math.round(amount * 1_000_000) / 1_000_000;

const mean = (values: readonly number[]): number =>
  inMicros(values.reduce((sum, each) => sum + each, 0) / values.length);

const isPriced = (entry: EntryOutcome, currency: string): boolean =>
  entry.hasEnded &&
  entry.measures !== null &&
  totalCostOf(entry.measures) !== null &&
  entry.spent.unpriced === 0 &&
  entry.spent.spends.every((each) => each.currency === currency);

// What the priced repeats of a task cost for each one scored; null when no scored repeat has a price.
const costOf = (
  repeats: readonly EntryOutcome[],
  currency: string,
): number | null => {
  const priced = repeats.filter((each) => isPriced(each, currency));
  const scored = priced.filter(
    (each) => each.concluded && each.succeeded !== null,
  ).length;

  return scored === 0
    ? null
    : spentIn(spendOf(priced.map((each) => each.spent)), currency).amount /
        scored;
};

/**
 * Compares cost as success is compared: on the tasks both replays scored. A run
 * without a price is left out, and so is a task that then has no price on one
 * side, so a missing price makes neither config look cheaper. Null when missing
 * prices leave fewer tasks than a comparison needs: the cost is then not known,
 * which is not the same as no less.
 */
export const costsBetween = (
  candidate: ReplayOutcome,
  baseline: ReplayOutcome,
  runSubset: readonly RunId[] | null = null,
): CostComparison | null => {
  const { currency } = candidate;

  if (baseline.currency !== currency) {
    return null;
  }

  const theirs = taskSuccessesOf(baseline, runSubset);
  const shared = [...taskSuccessesOf(candidate, runSubset).keys()].filter(
    (original) => theirs.has(original),
  );
  const ourRepeats = repeatsByOriginal(candidate.entries);
  const theirRepeats = repeatsByOriginal(baseline.entries);
  const priced = shared.flatMap((original) => {
    const ours = costOf(ourRepeats.get(original) ?? [], currency);
    const against = costOf(theirRepeats.get(original) ?? [], currency);

    return ours === null || against === null
      ? []
      : [{ candidate: ours, baseline: against }];
  });

  if (
    priced.length === 0 ||
    (priced.length < shared.length && priced.length < MIN_PAIRED_TASKS)
  ) {
    return null;
  }

  return {
    candidate: mean(priced.map((each) => each.candidate)),
    baseline: mean(priced.map((each) => each.baseline)),
    tasks: priced.length,
  };
};
