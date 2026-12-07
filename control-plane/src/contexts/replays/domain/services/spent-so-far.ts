import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { Money } from '@replays/domain/value-objects/money.vo';

const inCurrency = (spends: readonly Money[], currency: string): Money =>
  spends
    .filter((each) => each.currency === currency)
    .reduce((sum, each) => sum.plus(each), Money.none(currency));

// What a running search spent so far: what it recorded, the runs of its replays still running, which it records only once they end, and judging its runs, which a ledger of its own keeps.
export const searchSpentSoFar = (
  search: Search,
  replays: readonly Replay[],
  judging: readonly Money[],
): Money => {
  const { currency } = search.budget.ceiling;
  const unended = search.unendedReplays;
  const running = replays
    .filter((each) => unended.some((id) => id.equals(each.id)))
    .map((each) => each.charged);

  return search.spent
    .plus(inCurrency(running, currency))
    .plus(inCurrency(judging, currency));
};

// What a calibration outside a search spent so far: its runs and judging them.
export const calibrationSpentSoFar = (
  replay: Replay,
  judging: readonly Money[],
): Money => replay.charged.plus(inCurrency(judging, replay.ceiling.currency));
