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
import type { StationSearchRead } from '@replays/domain/value-objects/station-search-read';
import { firstOf } from '@shared-kernel/domain/item-at';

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

// When a search made its pick; for a pick kept before R11-P1-105, when the search ended.
const decidedAtOf = (search: StationSearchRead): Date =>
  search.pick?.decidedAt ?? search.endedAt ?? search.startedAt;

// Its pick waits for another config pull request (R11-P1-104).
const waits = (search: StationSearchRead): boolean =>
  search.state === 'finished' &&
  search.pick?.outcome === 'declined' &&
  search.pick.reason === 'pull-request-open';

// Ended as superseded before R11-P1-105 knew which search has a newer result: it may be taken back. One superseded since is not.
const supersededBefore = (search: StationSearchRead): boolean =>
  search.state === 'finished' &&
  search.pick?.outcome === 'declined' &&
  search.pick.reason === 'superseded' &&
  search.pick.decidedAt === undefined;

// Made again, and its config pull request is to open.
const opens = (search: StationSearchRead): boolean =>
  search.pick?.outcome === 'picked' && search.pick.repicked === true;

// A result for the station: a change picked, or one that waits for another config pull request.
const hasResult = (search: StationSearchRead): boolean =>
  search.state === 'finished' &&
  (search.pick?.outcome === 'picked' || waits(search));

// Not stopped, and no pick yet: it runs, or waits for its gate tasks.
const resultToCome = (search: StationSearchRead): boolean =>
  search.state !== 'stopped' && search.pick === null;

// The same pattern, or, for searches that aim at none, the same objective. A change for another pattern is no newer result for this one; one that wrote the same fields is told on the pick again (waitedPickOf).
const samePattern = (
  one: StationSearchRead,
  other: StationSearchRead,
): boolean =>
  one.pattern === other.pattern &&
  (one.pattern !== null || one.objective === other.objective);

const decidedLater = (
  one: StationSearchRead,
  other: StationSearchRead,
): boolean => {
  const oneAt = decidedAtOf(one).getTime();
  const otherAt = decidedAtOf(other).getTime();

  return (
    oneAt > otherAt ||
    (oneAt === otherAt && one.searchId.value > other.searchId.value)
  );
};

/**
 * Another search of the station has a newer result than a pick that waited
 * for another config pull request: a search for the same pattern that has a
 * result, decided after this pick, the search id breaking a tie. A search
 * that stopped, failed, or ended without a change has no result; one for
 * another pattern has none for this pattern (R11-P1-105).
 */
export const outranked = (
  waiting: StationSearchRead,
  atStation: readonly StationSearchRead[],
): boolean =>
  atStation.some(
    (other) =>
      !other.searchId.equals(waiting.searchId) &&
      samePattern(other, waiting) &&
      hasResult(other) &&
      decidedLater(other, waiting),
  );

// A search for the same pattern that started after the pick decided and has its result to come: the pick waits for it, then looks again.
const heldBack = (
  waiting: StationSearchRead,
  atStation: readonly StationSearchRead[],
): boolean =>
  atStation.some(
    (other) =>
      !other.searchId.equals(waiting.searchId) &&
      samePattern(other, waiting) &&
      resultToCome(other) &&
      other.startedAt.getTime() > decidedAtOf(waiting).getTime(),
  );

// The picks at one station that wait for another config pull request, and what becomes of each.
export interface WaitTurn {
  // The pick made again now, if any: no search outranks it, none holds it back, and no config pull request is open or to open at the station. The one that decided first goes first.
  readonly turn: StationSearchRead | null;
  // Each pick that waits and another search outranks: it ends as superseded.
  readonly superseded: readonly StationSearchRead[];
  // Each pick superseded before R11-P1-105 that another search outranks after all: it is not made again, and gets the time this is known.
  readonly confirmed: readonly StationSearchRead[];
  // A pick made again whose config pull request is to open, or one that waits to be made again: a result to come at the station (pendingPickOf).
  readonly pending: 'waiting' | 'opening' | null;
}

/**
 * candidates: the station's picks that wait, ended as superseded, or were
 * made again (repickCandidatesAt). atStation: every search of the station.
 * opened: the searches among candidates whose config pull request exists.
 */
export const waitTurnOf = (input: {
  readonly candidates: readonly StationSearchRead[];
  readonly atStation: readonly StationSearchRead[];
  readonly pullRequestOpen: boolean;
  readonly opened: ReadonlySet<string>;
}): WaitTurn => {
  const { candidates, atStation } = input;
  const superseded = candidates.filter(
    (each) => waits(each) && outranked(each, atStation),
  );
  const confirmed = candidates.filter(
    (each) => supersededBefore(each) && outranked(each, atStation),
  );
  const opening = candidates.some(
    (each) => opens(each) && !input.opened.has(each.searchId.value),
  );
  const turn = firstOf(
    candidates
      .filter(
        (each) =>
          (waits(each) || supersededBefore(each)) &&
          !outranked(each, atStation) &&
          !heldBack(each, atStation),
      )
      .sort((one, other) => (decidedLater(one, other) ? 1 : -1)),
  );
  const ready =
    !input.pullRequestOpen && !opening && turn !== undefined ? turn : null;

  return {
    turn: ready,
    superseded,
    confirmed,
    pending: opening ? 'opening' : ready ? 'waiting' : null,
  };
};
