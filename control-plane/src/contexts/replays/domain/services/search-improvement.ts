import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { gainBetween } from '@replays/domain/services/gain-estimate';
import {
  isCheaperAtParity,
  rankedOf,
} from '@replays/domain/services/search-ranking';
import { scoredOn, scoresOf } from '@replays/domain/services/search-scores';
import type { EntryReason } from '@replays/domain/value-objects/entry-reason';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

export const improvedOnBestBefore = (
  search: Search,
  replayId: ReplayId,
  replays: readonly ReplayOutcome[],
  minGain: number,
): boolean => {
  const at = search.iterations.findIndex((each) =>
    each.proposals.some((proposal) => proposal.replay.is(replayId)),
  );
  const candidate = replays.find((each) => each.id.equals(replayId));

  if (at < 0 || candidate?.current !== 'finished') {
    return false;
  }

  const before = new Set(
    search.iterations
      .slice(0, at)
      .flatMap((each) => each.proposals)
      .map((each) => each.candidateId.value),
  );
  const scores = scoresOf(search, replays, minGain);
  const best = firstOf(
    rankedOf(
      [scores.seed, ...scores.candidates].filter(
        (each) =>
          each.finished && (each.seed || before.has(each.candidateId.value)),
      ),
      search.objective,
    ),
  );
  const bestReplay = replays.find((each) =>
    each.id.equals(best?.replayId ?? search.seed.replay.replayId),
  );

  if (!bestReplay) {
    return false;
  }

  const runSubset = search.split.searchedRuns;
  const estimate = gainBetween(candidate, bestReplay, minGain, runSubset);

  if (!estimate) {
    return false;
  }
  if (search.objective === 'success') {
    return estimate.significance === 'better';
  }

  const currency = search.budget.ceiling.currency;
  const cost = scoredOn(candidate, runSubset, currency).costPerRun;
  const bestCost = scoredOn(bestReplay, runSubset, currency).costPerRun;

  return isCheaperAtParity(estimate.significance, cost, bestCost);
};

/**
 * Whether a search's seed replay ended with no entry judged because no task of
 * its set had an accepted change the judge could compare with. Every candidate
 * would then score nothing too. A judge that failed for another reason (an
 * error, an interruption) may judge the next replay, so that does not count.
 * A seed stopped at its ceiling counts once none of its runs ended.
 */
const lackedAReference = (reason: EntryReason): boolean =>
  reason.code === 'unjudged' && reason.detail === 'no-reference';

export const seedJudgedNone = (
  search: Search,
  replayId: ReplayId,
  replays: readonly ReplayOutcome[],
): boolean => {
  if (!search.seed.replay.is(replayId)) {
    return false;
  }

  const seed = replays.find((each) => each.id.equals(replayId));

  if (seed?.current === 'ceiling-reached') {
    return !seed.entries.some(
      (each) =>
        each.ending !== null &&
        each.ending !== 'not-run' &&
        each.ending !== 'unreplayable',
    );
  }

  return (
    seed?.current === 'finished' &&
    seed.entries.every((each) => each.verdict === null) &&
    seed.entries.some((each) => each.reasons.some(lackedAReference)) &&
    seed.entries.every((each) =>
      each.reasons.every(
        (reason) => reason.code !== 'unjudged' || lackedAReference(reason),
      ),
    )
  );
};
