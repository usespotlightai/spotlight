import {
  type CalibrationMeasure,
  StationCalibration,
} from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  type CalibrationShortfall,
  calibrationShortfallsOf,
  isEnoughToCalibrate,
  readsSuccess,
} from '@replays/domain/services/replay-calibration';
import type { SearchWarning } from '@replays/domain/services/search-warnings';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';

export const CALIBRATION_STATUSES = [
  'missing',
  'stale',
  'too-few',
  'off-live',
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

  if (shortfalls.length > 0) {
    return { kind: 'off-live', calibration: current, shortfalls, measuring };
  }

  return readsSuccess(current.figures, standard)
    ? { kind: 'tracks-live', calibration: current, measuring }
    : { kind: 'too-few', calibration: current, measuring };
};

export type CalibrationGate =
  | { readonly kind: 'go'; readonly warning: SearchWarning | null }
  | { readonly kind: 'calibrating' }
  | { readonly kind: 'refused'; readonly warning: SearchWarning };

const warningOf = (
  status: CalibrationStatus,
  standard: CalibrationStandard,
  tasks: number,
  uncorrected: number,
): SearchWarning | null => {
  if (status.kind === 'off-live') {
    const { figures } = status.calibration;

    return {
      kind: 'replay-off-live',
      shortfalls: status.shortfalls,
      success: figures.success ?? 0,
      discordance: figures.discordance ?? 0,
      runs: figures.runs,
      pairedTasks: figures.pairedTasks,
      minSuccess: standard.minSuccess,
      maxDiscordance: standard.maxDiscordance,
    };
  }
  if (
    status.kind === 'too-few' ||
    tasks < standard.minTasks ||
    uncorrected < standard.minTasks
  ) {
    const measured = status.kind === 'too-few' ? status.calibration : null;

    return {
      kind: 'replay-uncalibrated',
      pairedTasks: measured?.figures.pairedTasks ?? 0,
      minTasks: standard.minTasks,
      tasks,
      uncorrectedTasks: uncorrected,
      measured: measured !== null,
    };
  }

  return null;
};

// Without a reading for the config, the search's own seed measures one, once;
// while another replay measures, the search waits for it. A reading of too few
// tasks is measured again by the seed once the set grew past the one it read
// and has enough tasks (remeasures). A seed never measures a set with too few
// tasks people accepted without a correction (uncorrected): its success could
// not be read.
export const calibrationGateOf = (
  status: CalibrationStatus,
  standard: CalibrationStandard,
  tasks: number,
  remeasures = false,
  uncorrected = tasks,
): CalibrationGate => {
  if (
    status.kind === 'tracks-live' ||
    (status.kind === 'too-few' &&
      remeasures &&
      !status.measuring &&
      tasks >= standard.minTasks &&
      uncorrected >= standard.minTasks)
  ) {
    return { kind: 'go', warning: null };
  }

  const warning = warningOf(status, standard, tasks, uncorrected);

  if (!standard.refuses) {
    return { kind: 'go', warning };
  }
  if (status.measuring) {
    return { kind: 'calibrating' };
  }

  return warning ? { kind: 'refused', warning } : { kind: 'go', warning };
};

export const stopsSearch = (
  calibration: StationCalibration,
  standard: CalibrationStandard,
): boolean =>
  standard.refuses &&
  calibrationStatusOf({
    current: calibration,
    newest: calibration,
    measuring: null,
    standard,
  }).kind !== 'tracks-live';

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
  measures.reduce<StationCalibration | null>(
    (current, measure) =>
      current
        ? current.remeasured(measure, standard)
        : StationCalibration.measured({ ...config, ...measure }),
    kept,
  );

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
