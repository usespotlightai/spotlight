import type { ChangeStatus } from '@replays/domain/services/change-status';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';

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
 * proof does not hold on what the station runs now (R11-P1-104).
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
