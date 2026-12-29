import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { readsCalibration } from '@replays/domain/services/replay-calibration';
import {
  isClaimAttempt,
  type JudgingAttempt,
} from '@replays/domain/value-objects/judging-attempt';

// Whether a judging tells only its own replay about the run: a second judging also reads the judge, a proposal's marks prove the proposal, and own work is read by the next calibration too.
const READ_BY_ITS_REPLAY_ALONE: Readonly<Record<JudgingAttempt, boolean>> = {
  1: true,
  2: false,
  3: true,
  4: true,
  5: false,
  6: false,
  7: false,
};

// Two changes are compared side by side for the config pull request of their search alone: no page, check or other search reads the verdict. A search that is wanted no more picks nothing, so it opens none.
export const comparisonLeftBy = (
  search: Pick<Search, 'wantedNoMore'> | null,
): boolean => search?.wantedNoMore === true;

export const readByItsReplayAlone = (attempt: JudgingAttempt): boolean =>
  READ_BY_ITS_REPLAY_ALONE[attempt];

// Nobody reads a replay that the stop of its search cut short, or one at its ceiling once its search is wanted no more, so its judgings that have not started are not needed. One at its ceiling that measured the station still stands as its calibration, which reads its judgings but not its marks of the pattern claim.
export const leftByItsSearch = (
  replay: Pick<
    Replay,
    'stoppedBecause' | 'current' | 'grows' | 'outcome' | 'liveCandidate'
  >,
  search: Pick<Search, 'wantedNoMore'> | null,
  attempt: JudgingAttempt,
): boolean =>
  search?.wantedNoMore === true &&
  (replay.stoppedBecause === 'search-ended' ||
    (replay.current === 'ceiling-reached' &&
      (isClaimAttempt(attempt) ||
        !readsCalibration(replay, { isLive: replay.liveCandidate }))));
