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

// When a pick that waits declined: when its search finished.
const declinedAt = (search: Search): number =>
  (search.endedAt ?? search.startedAt).getTime();

/**
 * Another search of the station has a newer result than a pick that waited
 * for another config pull request: one that started after it declined, so it
 * judged the station as it is now, or one that finished after it declined,
 * the search id breaking a tie. A search that started before the decline and
 * finished before it, or has not finished yet, has no newer result
 * (R11-P1-105). These are facts that only grow, so a pick another search
 * outranks stays outranked.
 */
export const outranked = (
  waiting: Search,
  atStation: readonly Search[],
): boolean => {
  const declined = declinedAt(waiting);

  return atStation.some((other) => {
    if (other.id.equals(waiting.id)) {
      return false;
    }
    if (other.startedAt.getTime() > declined) {
      return true;
    }

    const ended = other.current === 'finished' ? other.endedAt : null;

    return (
      ended !== null &&
      (ended.getTime() > declined ||
        (ended.getTime() === declined && other.id.value > waiting.id.value))
    );
  });
};

// The picks at one station that wait for another config pull request, or ended as superseded, and what becomes of each.
export interface WaitTurn {
  // The pick no other search of the station outranks, if any: the only one made again. One ended as superseded by mistake waits again (R11-P1-105).
  readonly turn: Search | null;
  // Each pick that waits and another search outranks: it ends as superseded.
  readonly superseded: readonly Search[];
}

export const waitTurnOf = (
  waiting: readonly Search[],
  atStation: readonly Search[],
): WaitTurn => {
  const mayPickAgain = waiting.filter(
    (each) => each.waitsForPullRequest || each.pickSuperseded,
  );

  return {
    turn: mayPickAgain.find((each) => !outranked(each, atStation)) ?? null,
    superseded: mayPickAgain.filter(
      (each) => each.waitsForPullRequest && outranked(each, atStation),
    ),
  };
};
