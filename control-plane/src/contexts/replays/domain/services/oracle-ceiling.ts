import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { Money } from '@replays/domain/value-objects/money.vo';

// The answer replay's ceiling: its search's share, which a seed sized to its calibration may have taken; null when nothing is left of it.
export const oracleCeilingOf = (
  baseline: Replay,
  search: Search | null,
): Money | null => {
  const share = search?.oracleShare ?? null;

  if (share?.amount === 0) {
    return null;
  }

  return share?.isWithin(baseline.ceiling) ? share : baseline.ceiling;
};
