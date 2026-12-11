import { replayRunPricesOf } from '@replays/domain/services/comparable-sample';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import type { ReplayStopCause } from '@replays/domain/value-objects/replay-stop-cause';

// Why a calibration ended before it replayed what it planned: at its ceiling, or as its runs cost well above its plan's price (R11-P3-16).
export type CalibrationStop =
  | { readonly kind: 'ceiling'; readonly ceiling: Money }
  | {
      readonly kind: 'mispriced';
      readonly measured: Money;
      readonly planned: Money;
    };

// Why the station's last calibration stopped short, what calibrating needs at the price now, and the ceiling a calibration started now replays under.
export interface CalibrationRetry {
  readonly stop: CalibrationStop;
  readonly needed: Money | null;
  readonly ceiling: Money;
}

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
export type CalibrationOutcome = 'read' | 'ceiling' | 'mispriced' | 'unread';

export const calibrationOutcomeOf = (
  stop: CalibrationStop | null,
  endedAt: Date,
  measuredAt: Date | null,
): CalibrationOutcome => {
  if (measuredAt !== null && measuredAt >= endedAt) {
    return 'read';
  }

  return stop?.kind ?? 'unread';
};
