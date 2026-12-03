import type { SearchScores } from '@replays/domain/services/search-scores';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';

interface Hashed {
  readonly id: CandidateId;
  readonly hashes: StationHashes;
}

// Candidates that run as the search's seed only measured the live config again, so they are never held out or picked.
export const changedScoresOf = (
  scores: SearchScores,
  seed: Hashed,
  proposed: readonly Hashed[],
): SearchScores => {
  const unchanged = proposed.filter(
    (each) => !each.id.equals(seed.id) && each.hashes.runsAs(seed.hashes),
  );

  return unchanged.length === 0
    ? scores
    : {
        ...scores,
        candidates: scores.candidates.filter(
          (each) => !unchanged.some((one) => one.id.equals(each.candidateId)),
        ),
      };
};
