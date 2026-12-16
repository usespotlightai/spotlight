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

// What a replay that spends its own ceiling, such as a calibration or a check's, spent so far, or in all once it ended: its runs and judging them.
export const replaySpentSoFar = (
  replay: Replay,
  judging: readonly Money[],
): Money => replay.charged.plus(inCurrency(judging, replay.ceiling.currency));

// A replay that reached its ceiling, or whose search did or spent it so far, starts no new judge session; one already asked for may finish (R11-P1-78).
export const ceilingStopsJudging = (
  replay: Pick<Replay, 'current'>,
  search: Pick<Search, 'stopReason'> | null,
  soFar: { readonly spent: Money; readonly ceiling: Money } | null,
): boolean =>
  replay.current === 'ceiling-reached' ||
  search?.stopReason === 'ceiling-reached' ||
  (soFar?.spent.meets(soFar.ceiling) ?? false);

// What a judging of a run does at its replay's ceiling: starts its session, waits for the replay to resume, or ends unjudged.
export type JudgingAtCeiling = 'judges' | 'holds' | 'stops';

// A calibration that pauses at its ceiling holds the judging instead, so a run it paid for is judged once it resumes.
export const judgingAtCeilingOf = (
  replay: Pick<Replay, 'current' | 'pausesAtCeiling'>,
  search: Pick<Search, 'stopReason'> | null,
  soFar: { readonly spent: Money; readonly ceiling: Money } | null,
): JudgingAtCeiling => {
  if (!ceilingStopsJudging(replay, search, soFar)) {
    return 'judges';
  }

  return replay.pausesAtCeiling && replay.current !== 'ceiling-reached'
    ? 'holds'
    : 'stops';
};

const DAY_MS = 24 * 60 * 60 * 1_000;

// How long a station shows what its last calibration cost once it ended.
const ENDED_CALIBRATION_SHOWN_MS = 7 * DAY_MS;

// The moment since which a station's last calibration still shows what it cost.
export const endedCalibrationsShownSince = (now: Date): Date =>
  new Date(now.getTime() - ENDED_CALIBRATION_SHOWN_MS);
