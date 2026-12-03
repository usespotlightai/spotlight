import { leftToAPerson } from '@replays/domain/services/hiding-checks';
import {
  dropsPattern,
  type PatternDrop,
} from '@replays/domain/services/pattern-recurrence';
import type { PickConstraints } from '@replays/domain/services/search-picks';
import { exceedsRegressionLimit } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type {
  SearchPick,
  SearchPickDecline,
} from '@replays/domain/value-objects/search-pick';
import { firstOf } from '@shared-kernel/domain/item-at';

type Scored = SearchScores['candidates'][number];

// The share of the seed's recurring tasks a candidate no longer shows it on, so a candidate compared on more tasks does not rank higher for that alone.
const fewer = (drop: PatternDrop | undefined): number =>
  drop && drop.seedRecurs > 0
    ? (drop.seedRecurs - drop.candidateRecurs) / drop.seedRecurs
    : Number.NEGATIVE_INFINITY;

const successOf = (candidate: Scored): number =>
  candidate.heldOutScore ?? candidate.searchScore ?? 0;

// The pattern decides; station success only guards against a loss, on the held-out tasks once the candidate was held out.
const declineOf = (
  candidate: Scored,
  drop: PatternDrop | undefined,
  threshold: ReplayThreshold | null,
  hiding: PickConstraints['hiding'],
): SearchPickDecline | null => {
  if (!drop || !dropsPattern(drop)) {
    return 'pattern-not-dropped';
  }
  if (
    (candidate.heldOutSignificance ?? candidate.searchedSignificance) ===
    'worse'
  ) {
    return 'success-regressed';
  }

  if (exceedsRegressionLimit(candidate.regressions, threshold)) {
    return 'over-regression-limit';
  }

  // A candidate that may hide the failure cuts the signal without fixing it.
  const findings =
    hiding.find((each) => each.candidateId.equals(candidate.candidateId))
      ?.findings ?? [];

  return leftToAPerson(findings, candidate.observability)
    ? 'needs-a-person'
    : null;
};

const rankedBy = (
  candidates: readonly Scored[],
  drops: ReadonlyMap<string, PatternDrop>,
): Scored[] => {
  const dropOf = (candidate: Scored) => drops.get(candidate.candidateId.value);

  return [...candidates].sort(
    (one, other) =>
      fewer(dropOf(other)) - fewer(dropOf(one)) ||
      successOf(other) - successOf(one) ||
      (one.costPerRun ?? Number.POSITIVE_INFINITY) -
        (other.costPerRun ?? Number.POSITIVE_INFINITY) ||
      one.candidateId.value.localeCompare(other.candidateId.value),
  );
};

// The candidates to hold out: those whose searched replays cut the pattern, the most first.
export const patternHeldOutOf = (
  scores: SearchScores,
  drops: ReadonlyMap<string, PatternDrop>,
  finished: (candidateId: Scored['candidateId']) => boolean,
): readonly Scored[] =>
  rankedBy(
    scores.candidates.filter((each) => {
      const drop = drops.get(each.candidateId.value);

      return (
        finished(each.candidateId) && drop !== undefined && dropsPattern(drop)
      );
    }),
    drops,
  );

export const patternPickOf = (
  scores: SearchScores,
  drops: ReadonlyMap<string, PatternDrop>,
  threshold: ReplayThreshold | null,
  constraints: PickConstraints,
): SearchPick => {
  if (constraints.stationGone) {
    return { outcome: 'declined', reason: 'station-gone' };
  }

  const dropOf = (candidate: Scored) => drops.get(candidate.candidateId.value);
  const ranked = rankedBy(
    scores.candidates.filter((each) => each.finished),
    drops,
  );
  const top = firstOf(ranked);

  if (top === undefined) {
    return { outcome: 'declined', reason: 'no-candidate' };
  }
  // No candidate replayed a pattern task the seed replayed too: nothing was compared.
  if (ranked.every((each) => (dropOf(each)?.tasks ?? 0) === 0)) {
    return { outcome: 'declined', reason: 'inconclusive', compared: 0 };
  }

  const passing = ranked.filter(
    (each) =>
      declineOf(each, dropOf(each), threshold, constraints.hiding) === null,
  );
  const fresh = passing.find(
    (each) =>
      !constraints.rejected.some((rejected) =>
        rejected.equals(each.candidateId),
      ),
  );

  if (fresh && constraints.pullRequestOpen) {
    return { outcome: 'declined', reason: 'pull-request-open' };
  }
  if (fresh) {
    return { outcome: 'picked', candidateId: fresh.candidateId };
  }

  return {
    outcome: 'declined',
    reason:
      passing.length > 0
        ? 'rejected-before'
        : (declineOf(top, dropOf(top), threshold, constraints.hiding) ??
          'no-candidate'),
  };
};
