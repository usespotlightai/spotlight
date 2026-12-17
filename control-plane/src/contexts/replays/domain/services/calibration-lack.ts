import type { CalibrationStatus } from '@replays/domain/services/calibration-status';
import {
  barOf,
  type CalibrationShortfall,
  isEnoughToCalibrate,
  passedEverySentBackSeen,
  type SetLack,
  setLackOf,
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
  // On the sent-back side of a change station that read too few sent-back tasks, every one it scored passed: the bar did not decide.
  readonly passedEverySeen?: true;
}

/**
 * What the replay set itself lacks, so only more decided work helps, with how many more tasks of that kind it needs;
 * null on a reading whose set holds enough, which a bigger calibration reads.
 */
export type SetShortfall =
  | { readonly lack: Exclude<SetLack, 'sides'>; readonly more: number }
  | { readonly lack: 'sides' };

/**
 * Why a reading of the live config could not let a search go on, with the counts that say so: too few tasks replayed
 * twice, too few first runs people sent back read at a station judged on the handover question, too few read on
 * either side, or figures that miss their bars. `set` says what the replay set lacks, so a reader can tell whether a
 * bigger calibration or more decided work helps.
 */
export type CalibrationLack =
  | {
      readonly kind: 'paired' | 'sent-back';
      readonly read: number;
      readonly needed: number;
      readonly set: SetShortfall | null;
      // The reading's replay stopped at its ceiling, so a bigger one reads more of a set that holds enough.
      readonly ceilingReached?: true;
    }
  | {
      readonly kind: 'sides';
      readonly accepted: number;
      readonly sentBack: number;
      readonly needed: number;
      readonly set: SetShortfall | null;
      readonly ceilingReached?: true;
    }
  | { readonly kind: 'off-live'; readonly misses: readonly CalibrationMiss[] };

/** The lack of a reading whose replay stopped at its ceiling says so: only then does a bigger ceiling help a set that holds enough (R11-P2-89). */
export const ceilingReachedIn = (
  lack: CalibrationLack,
  reached: boolean,
): CalibrationLack =>
  reached && lack.kind !== 'off-live'
    ? { ...lack, ceilingReached: true }
    : lack;

const setShortfallOf = (
  question: ReferenceQuestion,
  set: { readonly tasks: number; readonly sides: SideTasks },
  standard: CalibrationStandard,
): SetShortfall | null => {
  const lack = setLackOf(question, set.tasks, set.sides, standard);

  switch (lack) {
    case null:
      return null;
    case 'tasks':
      return { lack, more: standard.minTasks - set.tasks };
    case 'sent-back':
      return {
        lack,
        more: standard.minSideTasks - set.sides.sentBackTasks,
      };
    case 'sides':
      return { lack };
  }
};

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

        return {
          figure,
          count,
          of,
          bar: barOf(figure, standard),
          ...(figure === 'sent-back' &&
          passedEverySentBackSeen(question, figures, standard)
            ? { passedEverySeen: true as const }
            : {}),
        };
      }),
    };
  }
  if (status.kind !== 'too-few') {
    return null;
  }

  const { figures } = status.calibration;
  const short = setShortfallOf(question, set, standard);

  if (!isEnoughToCalibrate(figures, standard)) {
    return {
      kind: 'paired',
      read: figures.distinctPairedTasks,
      needed: standard.minTasks,
      set: short,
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
      set: short,
    };
  }

  return {
    kind: 'sides',
    accepted: figures.uncorrectedTasks,
    sentBack: figures.sentBackTasks,
    needed: standard.minSideTasks,
    set: short,
  };
};
