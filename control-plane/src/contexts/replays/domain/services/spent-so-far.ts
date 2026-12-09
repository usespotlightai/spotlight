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

// What a calibration outside a search spent so far, or in all once it ended: its runs and judging them.
export const calibrationSpentSoFar = (
  replay: Replay,
  judging: readonly Money[],
): Money => replay.charged.plus(inCurrency(judging, replay.ceiling.currency));

const DAY_MS = 24 * 60 * 60 * 1_000;

// How long a station shows what its last calibration cost once it ended.
const ENDED_CALIBRATION_SHOWN_MS = 7 * DAY_MS;

export const endedCalibrationsShownSince = (now: Date): Date =>
  new Date(now.getTime() - ENDED_CALIBRATION_SHOWN_MS);

// The station's newest calibration outside a search that ended within the week, whose cost stays shown once it no longer runs.
export const lastEndedCalibrationOf = (
  replays: readonly Replay[],
  now: Date,
): Replay | null => {
  const since = endedCalibrationsShownSince(now).getTime();

  return (
    replays
      .filter(
        (each) =>
          each.calibratedOutsideSearch &&
          (each.endedAt?.getTime() ?? 0) >= since,
      )
      .sort(
        (a, b) => (b.endedAt?.getTime() ?? 0) - (a.endedAt?.getTime() ?? 0),
      )[0] ?? null
  );
};
