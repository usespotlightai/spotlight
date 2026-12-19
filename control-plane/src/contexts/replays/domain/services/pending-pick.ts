import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';

// Waiting: a proven pick is to be picked again, as the config pull request it waited for merged or closed (R11-P1-104).
const PICK_PHASES = ['choosing', 'waiting', 'opening'] as const;

export type PickPhase = (typeof PICK_PHASES)[number];

export interface PickingSearch {
  readonly id: SearchId;
  readonly awaitsPick: boolean;
  readonly pickedCandidate: CandidateId | null;
}

/**
 * The pick a station has yet to make: its newest search chooses or opens its
 * own config pull request; or a pick that waited for another config pull
 * request is to be made again, or was made again and its config pull request
 * is to open (repick, from waitTurnOf). That pick need not be the newest
 * search's (R11-P1-105). While another config pull request is open, that one
 * is the station's change, and no result is to come (R11-P1-104).
 */
export const pendingPickOf = (
  newest: PickingSearch | null,
  pickHasPullRequest: boolean,
  repick: 'waiting' | 'opening' | null,
): PickPhase | null => {
  if (newest?.awaitsPick) {
    return 'choosing';
  }
  if (repick !== null) {
    return repick;
  }

  return newest && newest.pickedCandidate !== null && !pickHasPullRequest
    ? 'opening'
    : null;
};
