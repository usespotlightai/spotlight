import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { SearchPickDecline } from '@replays/domain/value-objects/search-pick';

export type CandidateStage =
  | 'screened-out'
  | 'gate-failed'
  | 'gate-regressed'
  | 'not-picked'
  | 'picked';

// A held-out candidate that did better there but cost the station's success.
const REGRESSED: readonly SearchPickDecline[] = [
  'over-regression-limit',
  'success-regressed',
];

// A held-out candidate that was not better there.
const NOT_BETTER: readonly SearchPickDecline[] = [
  'no-held-out-gain',
  'pattern-not-dropped',
  'not-cheaper',
];

// A decline names the reason of the search's best candidate, so it is the candidate's own only when it was the one candidate replayed.
const declinedStage = (
  reason: SearchPickDecline,
  alone: boolean,
): CandidateStage => {
  if (alone && REGRESSED.includes(reason)) {
    return 'gate-regressed';
  }

  return alone && NOT_BETTER.includes(reason) ? 'gate-failed' : 'not-picked';
};

/** How far each candidate whose searched replay finished got in an ended search: dropped at the screen, held out and failed or broke the station there, or picked. */
export const candidateStagesOf = (
  search: Search,
): readonly {
  readonly candidateId: CandidateId;
  readonly stage: CandidateStage;
}[] => {
  const { pick } = search;

  // A search stopped before its pick says nothing of its candidates.
  if (search.endedAt === null || pick === null) {
    return [];
  }

  const replayed = search.proposals.filter(
    (each) =>
      !each.candidateId.equals(search.seed.candidateId) &&
      each.replay.hasFinished,
  );

  return replayed.map(({ candidateId }) => {
    const heldOut = search.heldOut.some((each) =>
      each.candidateId.equals(candidateId),
    );

    // A pattern search may pick a candidate it judged on its searched replays alone.
    if (pick.outcome === 'picked') {
      return {
        candidateId,
        stage: pick.candidateId.equals(candidateId)
          ? 'picked'
          : heldOut
            ? 'not-picked'
            : 'screened-out',
      };
    }

    return {
      candidateId,
      stage: heldOut
        ? declinedStage(pick.reason, replayed.length === 1)
        : 'screened-out',
    };
  });
};
