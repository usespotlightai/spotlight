import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  type WaitTurn,
  waitTurnOf,
} from '@replays/domain/services/waiting-picks';
import type { StationSearchRead } from '@replays/domain/value-objects/station-search-read';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const NONE: WaitTurn = {
  turn: null,
  superseded: [],
  confirmed: [],
  pending: null,
};

/**
 * The picks at a station that wait for another config pull request, and what
 * becomes of each (waitTurnOf). Only a station with such a pick reads all its
 * searches, without their iterations (R11-P1-105).
 */
export const repickTurnAt = async (
  stationId: StationId,
  candidates: readonly StationSearchRead[],
  searches: SearchRepository,
  pullRequests: ConfigPullRequestRepository,
): Promise<WaitTurn> => {
  if (candidates.length === 0) {
    return NONE;
  }

  const opened = new Set<string>();

  for (const each of candidates) {
    if (
      each.pick?.outcome === 'picked' &&
      (await pullRequests.forCandidate(each.searchId, each.pick.candidateId))
    ) {
      opened.add(each.searchId.value);
    }
  }

  return waitTurnOf({
    candidates,
    atStation: await searches.picksAtStation(stationId),
    pullRequestOpen: await pullRequests.openAtStation(stationId),
    opened,
  });
};
