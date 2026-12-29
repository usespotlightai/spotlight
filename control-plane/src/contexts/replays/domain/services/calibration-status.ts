import {
  type CalibrationMeasure,
  type KeptAgainst,
  StationCalibration,
} from '@replays/domain/aggregates/station-calibration.aggregate';
import {
  borderlinesOf,
  type CalibrationBorderline,
  type CalibrationShortfall,
  type Counted,
  calibrationShortfallsOf,
  decidesFor,
  isEnoughToCalibrate,
  type PatternClaim,
  type PatternNoise,
  type SideTasks,
  setLackOf,
  sidesReadOf,
} from '@replays/domain/services/replay-calibration';
import type { SearchWarning } from '@replays/domain/services/search-warnings';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { NoiseDiscordance } from '@replays/domain/value-objects/candidate-proof';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';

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
  // The question the judge asks of the set's replays; on the handover question a reading decides only once it reads the sent-back side.
  readonly question: ReferenceQuestion;
}): CalibrationStatus => {
  const { current, newest, measuring, standard, question } = input;

  if (!current) {
    return newest
      ? { kind: 'stale', calibration: newest, measuring }
      : { kind: 'missing', measuring };
  }
  if (!isEnoughToCalibrate(current.figures, standard)) {
    return { kind: 'too-few', calibration: current, measuring };
  }

  const shortfalls = calibrationShortfallsOf(
    current.figures,
    standard,
    question,
  );
  const borderlines = borderlinesOf(current.figures, standard, question);
  const decides = decidesFor(question, current.figures, standard);
  // On the handover question the sent-back side is the station's only guard, so missing it is never a caveat.
  const sentBackGuardFails =
    question === 'handover' && shortfalls.includes('sent-back');

  if (
    shortfalls.length > 0 &&
    borderlines.length === shortfalls.length &&
    !sentBackGuardFails
  ) {
    return decides
      ? {
          kind: 'borderline',
          calibration: current,
          shortfalls,
          borderlines,
          measuring,
        }
      : { kind: 'too-few', calibration: current, measuring };
  }
  if (shortfalls.length > 0) {
    return { kind: 'off-live', calibration: current, shortfalls, measuring };
  }

  return decides
    ? { kind: 'tracks-live', calibration: current, measuring }
    : { kind: 'too-few', calibration: current, measuring };
};

// Whether a reading lets a search go on: it tracks live, or misses only within sampling error.
const decides = (kind: CalibrationStatus['kind'] | undefined): boolean =>
  kind === 'tracks-live' || kind === 'borderline';

// A seed calibrates when wanted, unless a deciding reading of the set since its last change is reused (R11-P3-31).
export const seedCalibrates = (
  wanted: boolean,
  status: CalibrationStatus | null,
  set: { readonly id: ReplaySetId; readonly changedAt: Date },
): boolean =>
  wanted &&
  !(
    status &&
    'calibration' in status &&
    decides(status.kind) &&
    status.calibration.readsSetAsItStands(set)
  );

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

// A set whose first runs give a reading the sides it decides on.
const isReadable = (
  tasks: number,
  sides: SideTasks,
  standard: CalibrationStandard,
  question: ReferenceQuestion,
): boolean => setLackOf(question, tasks, sides, standard) === null;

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
        unreachedRuns: status.calibration.figures.unreachedRuns,
        conflictOnlyRuns: status.calibration.figures.conflictOnlyRuns,
        unattributedRuns: status.calibration.figures.unattributedRuns,
        minSuccess: standard.minSuccess,
        maxSentBackSuccess: standard.maxSentBackSuccess,
        maxDiscordance: standard.maxDiscordance,
      }
    : null;

export type CalibrationCaveat = Extract<
  SearchWarning,
  {
    readonly kind:
      | 'replay-borderline'
      | 'replay-previous-judge'
      | 'replay-unread'
      | 'replay-noise-on-pattern'
      | 'replay-claim-on-pattern';
  }
>;

type NoiseOnPatternWarning = Extract<
  SearchWarning,
  { readonly kind: 'replay-noise-on-pattern' }
>;

type ClaimOnPatternWarning = Extract<
  SearchWarning,
  { readonly kind: 'replay-claim-on-pattern' }
>;

export interface LiveConfigKey {
  readonly fingerprint: StationFingerprint;
  readonly agentFingerprint: StationFingerprint;
}

// What a search of the station says about its calibration, so that one
// without a reading of the live config that tracks live never reads as
// calibrated: a reading within sampling error of a bar, one taken under the
// judge before the live one (DOP-73), or none that tracks live.
export const searchCaveatOf = (
  status: CalibrationStatus | null,
  standard: CalibrationStandard,
  live: LiveConfigKey | null,
): CalibrationCaveat | null => {
  if (status === null || live === null) {
    return null;
  }
  if (status.kind === 'borderline') {
    return caveatOf(status, standard);
  }
  if (
    status.kind === 'stale' &&
    status.calibration.isUnderPreviousJudgeOf(live)
  ) {
    return {
      kind: 'replay-previous-judge',
      measuredAt: status.calibration.measuredAt,
    };
  }

  return status.kind === 'tracks-live' ? null : { kind: 'replay-unread' };
};

// How far a calibration of the station is from a new reading: one measuring, one paused, or a borderline one waiting to grow.
export type CaveatProgress = 'measuring' | 'paused' | 'growing' | null;

export interface SearchabilityCaveat {
  readonly caveat: CalibrationCaveat;
  readonly progress: CaveatProgress;
}

// What a station's searchability says about its calibration whenever searches are not refused, waiting on a calibration or not (DOP-74).
export const searchabilityCaveatOf = (
  gate: CalibrationGate | null,
  status: CalibrationStatus | null,
  standard: CalibrationStandard,
  live: LiveConfigKey | null,
  paused = false,
): SearchabilityCaveat | null => {
  const caveat =
    gate && gate.kind !== 'refused'
      ? searchCaveatOf(status, standard, live)
      : null;

  if (!caveat) {
    return null;
  }
  if (status?.measuring) {
    return { caveat, progress: 'measuring' };
  }
  if (paused) {
    return { caveat, progress: 'paused' };
  }

  return {
    caveat,
    progress: gate?.kind === 'calibrating' ? 'growing' : null,
  };
};

// A reading off live on A/A discordance alone, whose noise sits on a
// pattern's own tasks, lets that pattern's search try a fix with the noise
// stated: the fix may remove it.
export const onlyNoiseMisses = (status: CalibrationStatus | null): boolean =>
  status?.kind === 'off-live' &&
  status.shortfalls.length === 1 &&
  status.shortfalls[0] === 'discordance';

export const noiseOnPatternOf = (
  noise: PatternNoise,
  standard: CalibrationStandard,
): NoiseOnPatternWarning => ({
  kind: 'replay-noise-on-pattern',
  inside: noise.inside,
  outside: noise.outside,
  maxDiscordance: standard.maxDiscordance,
});

export const patternNoiseGateOf = (
  gate: CalibrationGate,
  noise: PatternNoise | null,
  standard: CalibrationStandard,
): CalibrationGate =>
  gate.kind === 'refused' &&
  gate.warning.kind === 'replay-off-live' &&
  gate.warning.shortfalls.length === 1 &&
  gate.warning.shortfalls[0] === 'discordance' &&
  noise !== null
    ? { kind: 'go', warning: noiseOnPatternOf(noise, standard) }
    : gate;

export const claimOnPatternOf = ({
  claim,
  since,
  olderRuns,
}: PatternClaim): ClaimOnPatternWarning => ({
  kind: 'replay-claim-on-pattern',
  claim,
  since,
  olderRuns,
});

// A reading off live whose shortfall is only accepted runs older than the team's standard on the pattern's own claim lets that pattern's search go, the caveat stated (R11-P1-69).
export const patternClaimGateOf = (
  gate: CalibrationGate,
  claim: PatternClaim | null,
): CalibrationGate =>
  gate.kind === 'refused' &&
  gate.warning.kind === 'replay-off-live' &&
  claim !== null
    ? { kind: 'go', warning: claimOnPatternOf(claim) }
    : gate;

const warningOf = (
  status: CalibrationStatus,
  standard: CalibrationStandard,
  tasks: number,
  sides: SideTasks,
  question: ReferenceQuestion,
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
      sentBackMeasure: figures.sentBackMeasure,
      uncorrectedTasks: figures.uncorrectedTasks,
      sentBackTasks: figures.sentBackTasks,
      sidesRead: sidesReadOf(figures, standard),
      missedClaims: figures.missedClaims,
      referenceMisses: figures.referenceMisses,
      unreachedRuns: figures.unreachedRuns,
      conflictOnlyRuns: figures.conflictOnlyRuns,
      unattributedRuns: figures.unattributedRuns,
      minSuccess: standard.minSuccess,
      maxSentBackSuccess: standard.maxSentBackSuccess,
      maxDiscordance: standard.maxDiscordance,
      minSideTasks: standard.minSideTasks,
    };
  }
  if (status.kind === 'borderline') {
    return caveatOf(status, standard);
  }
  if (
    status.kind === 'too-few' ||
    !isReadable(tasks, sides, standard, question)
  ) {
    const measured = status.kind === 'too-few' ? status.calibration : null;

    return {
      kind: 'replay-uncalibrated',
      pairedTasks: measured?.figures.distinctPairedTasks ?? 0,
      minTasks: standard.minTasks,
      minSideTasks: standard.minSideTasks,
      tasks,
      uncorrectedTasks: sides.uncorrectedTasks,
      sentBackTasks: sides.sentBackTasks,
      measured: measured !== null,
      question,
      conflictOnlyRuns: measured?.figures.conflictOnlyRuns ?? 0,
      unattributedRuns: measured?.figures.unattributedRuns ?? 0,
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
  question: ReferenceQuestion = 'change',
): CalibrationGate => {
  if (status.kind === 'borderline') {
    const warning = warningOf(status, standard, tasks, sides, question);

    return standard.refuses && (status.measuring || grows)
      ? { kind: 'calibrating' }
      : { kind: 'go', warning };
  }
  if (
    status.kind === 'tracks-live' ||
    (status.kind === 'too-few' &&
      remeasures &&
      !status.measuring &&
      isReadable(tasks, sides, standard, question))
  ) {
    return { kind: 'go', warning: null };
  }

  const warning = warningOf(status, standard, tasks, sides, question);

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
  question: ReferenceQuestion,
): boolean => {
  const { kind } = calibrationStatusOf({
    current: calibration,
    newest: calibration,
    measuring: null,
    standard,
    question,
  });

  return standard.refuses && !decides(kind);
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
  set: KeptAgainst,
  kept: StationCalibration | null = null,
): StationCalibration | null =>
  measures.reduce<StationCalibration | null>((current, measure) => {
    if (current) {
      return current.remeasured(measure, standard, set);
    }

    return StationCalibration.measured({ ...config, ...measure });
  }, kept);

// The live config's own A/A pairs, once its reading pairs enough tasks.
export const measuredAaOf = (
  status: CalibrationStatus | null,
  standard: CalibrationStandard,
): (Counted & { readonly samples: number }) | null => {
  const measured =
    status && 'calibration' in status && status.kind !== 'stale'
      ? status.calibration.figures
      : null;

  return measured && isEnoughToCalibrate(measured, standard)
    ? {
        count: measured.discordantTasks,
        of: measured.pairedTasks,
        samples: measured.distinctPairedTasks,
      }
    : null;
};

// The live config's own A/A discordance, once its reading pairs enough tasks.
export const measuredDiscordanceOf = (
  status: CalibrationStatus | null,
  standard: CalibrationStandard,
): number | null => {
  const aa = measuredAaOf(status, standard);

  return aa && aa.of > 0 ? aa.count / aa.of : null;
};

// The A/A discordance the station's noise is read at: the live config's measured one, else the most the standard allows, marked assumed.
export const noiseDiscordanceOf = (
  status: CalibrationStatus | null,
  standard: CalibrationStandard,
): NoiseDiscordance => {
  const measured = measuredDiscordanceOf(status, standard);

  return measured === null
    ? { discordance: standard.maxDiscordance, assumed: true }
    : { discordance: measured, assumed: false };
};
