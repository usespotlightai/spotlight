import { listPriceOf } from '@replays/domain/services/model-price-share';
import {
  exceedsRegressionLimit,
  regressionsOf,
} from '@replays/domain/services/search-regressions';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { MAX_PER_ITERATION } from '@replays/domain/value-objects/search-budget.vo';
import { itemAt } from '@shared-kernel/domain/item-at';

// A model's version, as the numbers in its name, less a snapshot's date; an alias with no version follows its family's newest model.
const versionOf = (model: string): readonly number[] => {
  const numbers = (model.match(/\d+/g) ?? [])
    .filter((each) => each.length < 8)
    .map(Number);

  return numbers.length === 0 ? [Number.POSITIVE_INFINITY] : numbers;
};

const newer = (one: string, other: string): boolean => {
  const [mine, theirs] = [versionOf(one), versionOf(other)];

  for (let at = 0; at < Math.max(mine.length, theirs.length); at += 1) {
    const [a, b] = [mine[at] ?? -1, theirs[at] ?? -1];

    if (a !== b) {
      return a > b;
    }
  }

  // On a tie, the alias over a dated snapshot of it.
  return one.length < other.length;
};

/**
 * The models a cost search steps down to: of those the station's harness
 * runs, the ones listed cheaper than the live model, the newest of each
 * price, cheapest first. None when the live model is not priced.
 */
export const costLadderOf = (
  live: string | null,
  models: readonly string[],
): readonly string[] => {
  const livePrice = listPriceOf(live);

  if (livePrice === null) {
    return [];
  }

  const byPrice = new Map<number, string>();

  for (const model of models) {
    const price = listPriceOf(model);
    const kept = price === null ? undefined : byPrice.get(price);

    if (
      price !== null &&
      price < livePrice &&
      (kept === undefined || newer(model, kept))
    ) {
      byPrice.set(price, model);
    }
  }

  return [...byPrice.entries()]
    .sort(([one], [other]) => one - other)
    .map(([, model]) => model);
};

// How a rung of a search down the cost ladder went: passed, did not pass, not needed as a cheaper one passed, replaying or waiting its turn, or not proposed yet.
export const RUNG_STATES = [
  'passed',
  'failed',
  'skipped',
  'replaying',
  'unproposed',
] as const;

export type RungState = (typeof RUNG_STATES)[number];

export interface LadderRung {
  readonly model: string;
  readonly state: RungState;
}

// The rungs in order, the i-th proposal trying the i-th rung.
export const ladderRungsOf = (
  ladder: readonly string[],
  proposals: readonly {
    readonly improved: boolean | null;
    readonly ended: boolean;
  }[],
): readonly LadderRung[] => {
  const passedAt = proposals.findIndex((each) => each.improved === true);

  return ladder.map((model, at) => {
    const proposal = itemAt(proposals, at);

    if (passedAt !== -1 && at > passedAt) {
      return { model, state: 'skipped' };
    }
    if (proposal === undefined) {
      return { model, state: 'unproposed' };
    }
    if (proposal.improved === true) {
      return { model, state: 'passed' };
    }

    return { model, state: proposal.ended ? 'failed' : 'replaying' };
  });
};

// One iteration proposes a candidate for each rung, as many as an iteration may.
export const ladderCandidatesOf = (ladder: readonly string[]): number =>
  Math.min(ladder.length, MAX_PER_ITERATION);

// The rungs a plan of so many candidates funds: those nearest the live model, as a dearer model is likelier to hold its success, still cheapest first.
export const fundedRungsOf = (
  ladder: readonly string[],
  candidates: number,
): readonly string[] => (candidates <= 0 ? [] : ladder.slice(-candidates));

// A rung passes once its searched replay cut the pattern and regressed on no more searched tasks than the limit allows.
export const rungPasses = (input: {
  readonly cut: boolean;
  readonly regressions: number | null;
  readonly threshold: ReplayThreshold | null;
}): boolean =>
  input.cut &&
  input.regressions !== null &&
  !exceedsRegressionLimit(
    regressionsOf(input.regressions, null),
    input.threshold,
  );
