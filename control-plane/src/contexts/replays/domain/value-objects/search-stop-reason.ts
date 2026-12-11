export const SEARCH_STOP_REASONS = [
  'iterations-spent',
  'ceiling-reached',
  'stalled',
  'turned-off',
  'station-gone',
  'seed-failed',
  'seed-unjudged',
  'replay-uncalibrated',
  'not-replay-provable',
  'pattern-unmeasured',
  'superseded',
  'requested',
] as const;

export type SearchStopReason = (typeof SEARCH_STOP_REASONS)[number];

const RAN_ITS_COURSE = [
  'iterations-spent',
  'ceiling-reached',
  'stalled',
] as const satisfies readonly SearchStopReason[];

export type SearchCourseStopReason = (typeof RAN_ITS_COURSE)[number];

export type SearchCutShort = Exclude<SearchStopReason, SearchCourseStopReason>;

export const isCutShort = (
  reason: SearchStopReason,
): reason is SearchCutShort =>
  !(RAN_ITS_COURSE as readonly SearchStopReason[]).includes(reason);

// Stopped before it could say anything of what it was asked: by a person, by turning searches off, for a pattern's search, or because its seed could not be measured.
const WITHOUT_A_VERDICT = [
  'requested',
  'superseded',
  'turned-off',
  'seed-failed',
  'replay-uncalibrated',
  'pattern-unmeasured',
] as const satisfies readonly SearchCutShort[];

export const isWithoutAVerdict = (reason: SearchStopReason): boolean =>
  (WITHOUT_A_VERDICT as readonly SearchStopReason[]).includes(reason);

// Read off the seed's pattern tasks: the rest of a calibrating seed still measures the station.
const READ_OFF_THE_SEED = [
  'not-replay-provable',
  'pattern-unmeasured',
] as const satisfies readonly SearchCutShort[];

export const leavesSeedMeasuring = (reason: SearchStopReason): boolean =>
  (READ_OFF_THE_SEED as readonly SearchStopReason[]).includes(reason);
