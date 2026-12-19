import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  type ChangeStatus,
  changeStatusOf,
  pickChangeOf,
} from '@replays/domain/services/change-status';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';

// The station's live config: its fingerprint and block.
export interface LiveStation {
  readonly fingerprint: StationFingerprint;
  readonly block: StationBlock;
}

// The station's live config when a pick that waited for another config pull request is made again.
export interface WaitedLive {
  readonly fingerprint: StationFingerprint;
  // Where the live config is on the fields the pick writes; null when Spotlight cannot tell them.
  readonly status: ChangeStatus | null;
}

/**
 * A pick that waited for another config pull request is made again on the
 * live config as it is now. It stands as an open config pull request stays
 * open (R11-P2-95): while the live config is still the seed it was proved
 * on, or still holds what it was proved on in each field it writes. Else its
 * proof does not hold on what the station runs now (R11-P1-104). Without a
 * live config Spotlight can read, the pick stands as it was made.
 */
export const waitedPickOf = (
  pick: SearchPick,
  seed: StationFingerprint,
  live: WaitedLive | null,
): SearchPick =>
  pick.outcome !== 'picked' ||
  live === null ||
  live.fingerprint.equals(seed) ||
  live.status?.kind === 'pending'
    ? pick
    : {
        outcome: 'declined',
        reason: 'live-changed',
        ...(pick.proofs ? { proofs: pick.proofs } : {}),
      };

// The live config on the fields a pick writes over the search's seed: null without a live config, or for a decline.
export const waitedLiveOf = (
  search: Search,
  pick: SearchPick,
  found: readonly Candidate[],
  live: LiveStation | null,
): WaitedLive | null => {
  if (!live || pick.outcome !== 'picked') {
    return null;
  }

  const change = pickChangeOf(search, pick.candidateId, found);

  return {
    fingerprint: live.fingerprint,
    status: change && changeStatusOf(change, live.block),
  };
};

// The picks at one station that wait for another config pull request, and what becomes of each.
export interface WaitTurn {
  // The newest search of the station, when its pick waits: the only one picked again, as only its result is pending (pendingPickOf).
  readonly turn: Search | null;
  // Every other: a newer search of the station has the newer result.
  readonly superseded: readonly Search[];
}

export const waitTurnOf = (
  waiting: readonly Search[],
  newest: Search | null,
): WaitTurn => {
  const turn = newest?.waitsForPullRequest ? newest : null;

  return {
    turn,
    superseded: waiting.filter(
      (each) =>
        each.waitsForPullRequest && (turn === null || !each.id.equals(turn.id)),
    ),
  };
};
