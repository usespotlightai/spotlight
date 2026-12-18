import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';

// Waiting: a proven pick waits for another config pull request at the station to merge or close (R11-P1-104).
const PICK_PHASES = ['choosing', 'waiting', 'opening'] as const;

export type PickPhase = (typeof PICK_PHASES)[number];

export interface PickingSearch {
  readonly id: SearchId;
  readonly awaitsPick: boolean;
  readonly waitsForPullRequest: boolean;
  readonly pickedCandidate: CandidateId | null;
}

export const pendingPickOf = (
  newest: PickingSearch | null,
  pickHasPullRequest: boolean,
): PickPhase | null => {
  if (!newest) {
    return null;
  }
  if (newest.awaitsPick) {
    return 'choosing';
  }
  if (newest.waitsForPullRequest) {
    return 'waiting';
  }

  return newest.pickedCandidate !== null && !pickHasPullRequest
    ? 'opening'
    : null;
};
