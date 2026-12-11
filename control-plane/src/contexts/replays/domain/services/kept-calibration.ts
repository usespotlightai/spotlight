import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';

// A calibrating seed its search kept as the station's calibration once its pattern's reading cut the search short.
export const keptBySearch = (replay: Replay, search: Search | null): boolean =>
  search !== null &&
  replay.searchId?.equals(search.id) === true &&
  search.keepsReplay(replay.id);

// The station's calibration while it replays: one started outside a search, or a seed its search kept.
export const calibratesStationNow = (
  replay: Replay,
  searches: readonly Search[],
): boolean =>
  replay.calibratesOutsideSearchNow ||
  (replay.isDispatching &&
    searches.some((search) => keptBySearch(replay, search)));
