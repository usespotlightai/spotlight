import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { pendingPickOf } from '@replays/domain/services/pending-pick';
import {
  outranked,
  type WaitTurn,
  waitTurnOf,
} from '@replays/domain/services/waiting-picks';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const NO_TURN: WaitTurn = { turn: null, superseded: [] };

/**
 * The picks at a station that wait for another config pull request, or ended
 * as superseded, and what becomes of each, once no config pull request is open
 * there. A pick ended as superseded that the newest search outranks stays so:
 * only when another may be made again are all the station's searches read.
 */
export const waitTurnAt = async (
  stationId: StationId,
  declines: readonly Search[],
  searches: SearchRepository,
  pullRequests: ConfigPullRequestRepository,
): Promise<WaitTurn> => {
  const newest = await searches.newestAtStation(stationId);
  const waiting = declines.filter(
    (each) =>
      each.waitsForPullRequest || !outranked(each, newest ? [newest] : []),
  );

  if (waiting.length === 0 || (await pullRequests.openAtStation(stationId))) {
    return NO_TURN;
  }

  return waitTurnOf(waiting, await searches.ofStation(stationId));
};

export const resultPendingAt = async (
  stationId: StationId,
  searches: SearchRepository,
  pullRequests: ConfigPullRequestRepository,
): Promise<boolean> => {
  const newest = await searches.newestAtStation(stationId);
  const picked = newest?.pickedCandidate ?? null;
  const pickHasPullRequest =
    newest !== null &&
    picked !== null &&
    (await pullRequests.forCandidate(newest.id, picked)) !== null;
  const { turn } = await waitTurnAt(
    stationId,
    await searches.waitingDeclinesAt(stationId),
    searches,
    pullRequests,
  );

  return pendingPickOf(newest, pickHasPullRequest, turn !== null) !== null;
};
