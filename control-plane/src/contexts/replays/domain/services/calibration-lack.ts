import type { CalibrationStatus } from '@replays/domain/services/calibration-status';
import {
  barOf,
  type CalibrationShortfall,
  isEnoughToCalibrate,
  shortfallCountsOf,
  type SideTasks,
  sidesReadOf,
} from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';

// A figure a reading missed its bar on, with the counts it was read on.
export interface CalibrationMiss {
  readonly figure: CalibrationShortfall;
  readonly count: number;
  readonly of: number;
  readonly bar: number;
}

/**
 * Why a reading of the live config could not let a search go on, with the counts that say so: too few tasks replayed
 * twice, too few first runs people sent back read at a station judged on the handover question, too few read on
 * either side, or figures that miss their bars. `inSet` is what the replay set holds, so a reader can tell whether a
 * bigger calibration or more decided work helps.
 */
export type CalibrationLack =
  | {
      readonly kind: 'paired';
      readonly read: number;
      readonly needed: number;
      readonly inSet: number;
    }
  | {
      readonly kind: 'sent-back';
      readonly read: number;
      readonly needed: number;
      readonly inSet: number;
    }
  | {
      readonly kind: 'sides';
      readonly accepted: number;
      readonly sentBack: number;
      readonly needed: number;
      readonly inSet: SideTasks;
    }
  | { readonly kind: 'off-live'; readonly misses: readonly CalibrationMiss[] };

/** What a reading that stops a search lacks; null for one that lets it go on. */
export const calibrationLackOf = (
  status: CalibrationStatus,
  standard: CalibrationStandard,
  question: ReferenceQuestion,
  set: { readonly tasks: number; readonly sides: SideTasks },
): CalibrationLack | null => {
  if (status.kind === 'off-live') {
    const { figures } = status.calibration;

    return {
      kind: 'off-live',
      misses: status.shortfalls.map((figure) => {
        const { count, of } = shortfallCountsOf(figures, figure);

        return { figure, count, of, bar: barOf(figure, standard) };
      }),
    };
  }
  if (status.kind !== 'too-few') {
    return null;
  }

  const { figures } = status.calibration;

  if (!isEnoughToCalibrate(figures, standard)) {
    return {
      kind: 'paired',
      read: figures.distinctPairedTasks,
      needed: standard.minTasks,
      inSet: set.tasks,
    };
  }
  if (
    question === 'handover' &&
    !sidesReadOf(figures, standard).includes('sent-back')
  ) {
    return {
      kind: 'sent-back',
      read: figures.sentBackTasks,
      needed: standard.minSideTasks,
      inSet: set.sides.sentBackTasks,
    };
  }

  return {
    kind: 'sides',
    accepted: figures.uncorrectedTasks,
    sentBack: figures.sentBackTasks,
    needed: standard.minSideTasks,
    inSet: set.sides,
  };
};
