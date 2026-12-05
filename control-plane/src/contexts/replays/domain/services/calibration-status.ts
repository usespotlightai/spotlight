import {
  type CalibrationMeasure,
  StationCalibration,
} from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  borderlinesOf,
  type CalibrationBorderline,
  type CalibrationShortfall,
  calibrationShortfallsOf,
  isEnoughToCalibrate,
  readsEitherSide,
  type SideTasks,
  sidesReadOf,
} from '@replays/domain/services/replay-calibration';
import type { SearchWarning } from '@replays/domain/services/search-warnings';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';

export const CALIBRATION_STATUSES = [
  'missing',
  'stale',
  'too-few',
  'off-live',
  'borderline',
  'tracks-live',
] as const;

export type CalibrationStatus =
  | { readonly kind: 'missing'; readonly measuring: ReplayId | null }
  | {
      readonly kind: 'stale';
      readonly calibration: StationCalibration;
      readonly measuring: ReplayId | null;
    }
  | {
      readonly kind: 'too-few';
      readonly calibration: StationCalibration;
      readonly measuring: ReplayId | null;
    }
  | {
      readonly kind: 'off-live';
      readonly calibration: StationCalibration;
      readonly shortfalls: readonly CalibrationShortfall[];
      readonly measuring: ReplayId | null;
    }
  | {
      // Every figure that misses its bar misses it within its sampling error: a search may run, with a caveat, once no more tasks grow the reading.
      readonly kind: 'borderline';
      readonly calibration: StationCalibration;
      readonly shortfalls: readonly CalibrationShortfall[];
      readonly borderlines: readonly CalibrationBorderline[];
      readonly measuring: ReplayId | null;
    }
  | {
      readonly kind: 'tracks-live';
      readonly calibration: StationCalibration;
      readonly measuring: ReplayId | null;
    };

export const calibrationStatusOf = (input: {
  readonly current: StationCalibration | null;
  readonly newest: StationCalibration | null;
  readonly measuring: ReplayId | null;
  readonly standard: CalibrationStandard;
}): CalibrationStatus => {
  const { current, newest, measuring, standard } = input;

  if (!current) {
    return newest
      ? { kind: 'stale', calibration: newest, measuring }
      : { kind: 'missing', measuring };
  }
  if (!isEnoughToCalibrate(current.figures, standard)) {
    return { kind: 'too-few', calibration: current, measuring };
  }

  const shortfalls = calibrationShortfallsOf(current.figures, standard);
  const borderlines = borderlinesOf(current.figures, standard);

  if (shortfalls.length > 0 && borderlines.length === shortfalls.length) {
    return {
      kind: 'borderline',
      calibration: current,
      shortfalls,
      borderlines,
      measuring,
    };
  }
  if (shortfalls.length > 0) {
    return { kind: 'off-live', calibration: current, shortfalls, measuring };
  }

  return readsEitherSide(current.figures, standard)
    ? { kind: 'tracks-live', calibration: current, measuring }
    : { kind: 'too-few', calibration: current, measuring };
};

export interface SettledReading {
  readonly calibration: StationCalibration;
  // What the reading falls short on; none on a station that tracks live or reads too few tasks.
  readonly shortfalls: readonly CalibrationShortfall[];
}

/**
 * A reading of the live config nothing is measuring again: off live, within
 * sampling error of it, or one that tracks live or reads too few tasks to
 * judge either side, whose judge may still disagree with itself.
 */
export const settledReadingOf = (
  status: CalibrationStatus | null,
): SettledReading | null => {
  switch (status?.kind) {
    case 'off-live':
    case 'borderline':
    case 'tracks-live':
    case 'too-few':
      return status.measuring
        ? null
        : {
            calibration: status.calibration,
            shortfalls: 'shortfalls' in status ? status.shortfalls : [],
          };
    case 'missing':
    case 'stale':
    case undefined:
      return null;
  }
};

export type CalibrationGate =
  | { readonly kind: 'go'; readonly warning: SearchWarning | null }
  | { readonly kind: 'calibrating' }
  | { readonly kind: 'refused'; readonly warning: SearchWarning };

// A set whose first runs give a reading at least one side to decide on.
const isReadable = (
  tasks: number,
  sides: SideTasks,
  standard: CalibrationStandard,
): boolean => tasks >= standard.minTasks && readsEitherSide(sides, standard);

export type BorderlineWarning = Extract<
  SearchWarning,
  { readonly kind: 'replay-borderline' }
>;

// What a station calibrated with a caveat says wherever it is searched.
export const caveatOf = (
  status: CalibrationStatus | null,
  standard: CalibrationStandard,
): BorderlineWarning | null =>
  status?.kind === 'borderline'
    ? {
        kind: 'replay-borderline',
        borderlines: status.borderlines,
        minSuccess: standard.minSuccess,
        maxSentBackSuccess: standard.maxSentBackSuccess,
        maxDiscordance: standard.maxDiscordance,
      }
    : null;

const warningOf = (
  status: CalibrationStatus,
  standard: CalibrationStandard,
  tasks: number,
  sides: SideTasks,
): SearchWarning | null => {
  if (status.kind === 'off-live') {
    const { figures } = status.calibration;

    return {
      kind: 'replay-off-live',
      shortfalls: status.shortfalls,
      success: figures.success ?? 0,
      discordance: figures.discordance ?? 0,
      runs: figures.runs,
      succeeded: figures.succeeded,
      pairedTasks: figures.pairedTasks,
      sentBackRuns: figures.sentBackRuns,
      sentBackSucceeded: figures.sentBackSucceeded,
      uncorrectedTasks: figures.uncorrectedTasks,
      sentBackTasks: figures.sentBackTasks,
      sidesRead: sidesReadOf(figures, standard),
      missedClaims: figures.missedClaims,
      minSuccess: standard.minSuccess,
      maxSentBackSuccess: standard.maxSentBackSuccess,
      maxDiscordance: standard.maxDiscordance,
      minSideTasks: standard.minSideTasks,
    };
  }
  if (status.kind === 'borderline') {
    return caveatOf(status, standard);
  }
  if (status.kind === 'too-few' || !isReadable(tasks, sides, standard)) {
    const measured = status.kind === 'too-few' ? status.calibration : null;

    return {
      kind: 'replay-uncalibrated',
      pairedTasks: measured?.figures.pairedTasks ?? 0,
      minTasks: standard.minTasks,
      minSideTasks: standard.minSideTasks,
      tasks,
      uncorrectedTasks: sides.uncorrectedTasks,
      sentBackTasks: sides.sentBackTasks,
      measured: measured !== null,
    };
  }

  return null;
};

// Without a reading for the config, the search's own seed measures one, once;
// while another replay measures, the search waits for it. A reading of too few
// tasks is measured again by the seed once the set grew past the one it read
// and has enough tasks (remeasures). A seed never measures a set whose first
// runs leave neither side, accepted or sent back, enough tasks to read. A
// borderline reading waits while a replay of more of the set's tasks can grow
// it, then lets the search go with its caveat.
export const calibrationGateOf = (
  status: CalibrationStatus,
  standard: CalibrationStandard,
  tasks: number,
  remeasures = false,
  sides: SideTasks = { uncorrectedTasks: tasks, sentBackTasks: 0 },
  grows = false,
): CalibrationGate => {
  if (status.kind === 'borderline') {
    const warning = warningOf(status, standard, tasks, sides);

    return standard.refuses && (status.measuring || grows)
      ? { kind: 'calibrating' }
      : { kind: 'go', warning };
  }
  if (
    status.kind === 'tracks-live' ||
    (status.kind === 'too-few' &&
      remeasures &&
      !status.measuring &&
      isReadable(tasks, sides, standard))
  ) {
    return { kind: 'go', warning: null };
  }

  const warning = warningOf(status, standard, tasks, sides);

  if (!standard.refuses) {
    return { kind: 'go', warning };
  }
  if (status.measuring) {
    return { kind: 'calibrating' };
  }

  return warning ? { kind: 'refused', warning } : { kind: 'go', warning };
};

// A search already seeding cannot wait for more tasks, so a borderline seed reading goes on with its caveat.
export const stopsSearch = (
  calibration: StationCalibration,
  standard: CalibrationStandard,
): boolean => {
  const { kind } = calibrationStatusOf({
    current: calibration,
    newest: calibration,
    measuring: null,
    standard,
  });

  return standard.refuses && kind !== 'tracks-live' && kind !== 'borderline';
};

// A reading folded from replays, oldest first, onto the one kept: replays
// that ended before readings were kept, or after the kept one was written.
export const calibrationFrom = (
  config: Omit<
    Parameters<typeof StationCalibration.measured>[0],
    keyof CalibrationMeasure
  >,
  measures: readonly CalibrationMeasure[],
  standard: CalibrationStandard,
  kept: StationCalibration | null = null,
): StationCalibration | null =>
  measures.reduce<StationCalibration | null>((current, measure) => {
    if (current) {
      return current.remeasured(measure, standard);
    }

    return measure.grows
      ? null
      : StationCalibration.measured({ ...config, ...measure });
  }, kept);

// The live config's own A/A discordance, once its reading pairs enough tasks.
export const measuredDiscordanceOf = (
  status: CalibrationStatus | null,
  standard: CalibrationStandard,
): number | null => {
  const measured =
    status && 'calibration' in status && status.kind !== 'stale'
      ? status.calibration.figures
      : null;

  return measured && isEnoughToCalibrate(measured, standard)
    ? measured.discordance
    : null;
};
