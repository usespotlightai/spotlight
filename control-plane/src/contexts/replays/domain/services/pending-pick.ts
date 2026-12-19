import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';

// Waiting: a proven pick is to be picked again, as the config pull request it waited for merged or closed (R11-P1-104).
const PICK_PHASES = ['choosing', 'waiting', 'opening'] as const;

export type PickPhase = (typeof PICK_PHASES)[number];

export interface PickingSearch {
  readonly id: SearchId;
  readonly awaitsPick: boolean;
  readonly waitsForPullRequest: boolean;
  readonly pickedCandidate: CandidateId | null;
}

/**
 * The pick the newest search of a station has yet to make. A pick that waits
 * while another config pull request is open is no result to come: that pull
 * request is the station's change, as before the pick waited (R11-P1-104).
 */
export const pendingPickOf = (
  newest: PickingSearch | null,
  pickHasPullRequest: boolean,
  pullRequestOpen: boolean,
): PickPhase | null => {
  if (!newest) {
    return null;
  }
  if (newest.awaitsPick) {
    return 'choosing';
  }
  if (newest.waitsForPullRequest) {
    return pullRequestOpen ? null : 'waiting';
  }

  return newest.pickedCandidate !== null && !pickHasPullRequest
    ? 'opening'
    : null;
};
