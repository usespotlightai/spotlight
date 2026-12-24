import {
  type PricedRuns,
  replayRunPricesOf,
} from '@replays/domain/services/comparable-sample';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import type { ReplayStopCause } from '@replays/domain/value-objects/replay-stop-cause';
import { plannedRunsCost } from '@replays/domain/value-objects/run-headroom';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';

// The priced runs a calibration reads its plan's price against before it stops for it.
const MISPRICED_AFTER_RUNS = 10;

// How far above its plan's price a calibration's runs may cost (R11-P3-16).
const MISPRICED_RATIO = 1.5;

// What a calibration a person started measured its runs at, once they cost well above its plan's price and every run it plans, at that price as a sized ceiling plans runs (R11-P1-83), no longer fits what its runs may spend; null while not.
export const outpricedPlanOf = (replay: {
  readonly calibration: boolean;
  readonly searchId: SearchId | null;
  readonly plannedRate: Money | null;
  readonly runsPart: Money;
  readonly entries: readonly { readonly totalCost: Money | null }[];
}): PricedRuns | null => {
  const planned = replay.plannedRate;

  if (
    !replay.calibration ||
    replay.searchId !== null ||
    !planned ||
    planned.amount <= 0
  ) {
    return null;
  }

  const prices = replayRunPricesOf(replay, planned.currency);

  return prices &&
    prices.runs >= MISPRICED_AFTER_RUNS &&
    prices.perRun.amount > MISPRICED_RATIO * planned.amount &&
    !plannedRunsCost(prices, replay.entries.length).isWithin(replay.runsPart)
    ? prices
    : null;
};

// Why a calibration ended before it replayed what it planned: at its ceiling, or as its runs cost well above its plan's price (R11-P3-16).
export type CalibrationStop =
  | { readonly kind: 'ceiling'; readonly ceiling: Money }
  | {
      readonly kind: 'mispriced';
      readonly measured: Money;
      readonly planned: Money;
    };

// Why the station's last calibration stopped short, what calibrating needs at the price now, and the ceiling a retry replays under; null when that ceiling cannot pay for it.
export interface CalibrationRetry {
  readonly stop: CalibrationStop;
  readonly needed: Money;
  readonly retryCeiling: Money | null;
}

export const calibrationRetryOf = (
  stop: CalibrationStop,
  needed: Money | null,
  ceiling: Money,
): CalibrationRetry => {
  const need = needed ?? ceiling;

  return {
    stop,
    needed: need,
    retryCeiling: need.isWithin(ceiling) ? ceiling : null,
  };
};

export const calibrationStopOf = (replay: {
  readonly current: ReplayState;
  readonly stoppedBecause: ReplayStopCause | null;
  readonly ceiling: Money;
  readonly plannedRate: Money | null;
  readonly entries: readonly { readonly totalCost: Money | null }[];
}): CalibrationStop | null => {
  const planned = replay.plannedRate;
  const measured =
    planned && replayRunPricesOf(replay, planned.currency)?.perRun;

  if (replay.stoppedBecause === 'mispriced' && planned && measured) {
    return { kind: 'mispriced', measured, planned };
  }

  return replay.current === 'ceiling-reached'
    ? { kind: 'ceiling', ceiling: replay.ceiling }
    : null;
};

// How a calibration a person started ended: with a reading, or short of one and why.
export type CalibrationOutcome =
  | 'read'
  | 'ceiling'
  | 'mispriced'
  | 'judge-changed'
  | 'unread';

// The station's reading when it read enough tasks, measured when.
export interface EnoughReading {
  readonly measuredAt: Date;
}

export const calibrationOutcomeOf = (
  stop: CalibrationStop | null,
  endedAt: Date,
  reading: EnoughReading | null,
  stoppedBecause: ReplayStopCause | null = null,
): CalibrationOutcome => {
  // What it judged before then may count towards a reading of the judge before, which is not the station's any more.
  if (stoppedBecause === 'judge-changed') {
    return 'judge-changed';
  }

  return reading !== null && reading.measuredAt >= endedAt
    ? 'read'
    : (stop?.kind ?? 'unread');
};
