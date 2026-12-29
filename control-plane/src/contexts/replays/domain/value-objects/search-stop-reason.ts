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
  'judge-changed',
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

// Stopped before it could say anything of what it was asked: by a person, by turning searches off, for a pattern's search, because its seed could not be measured, or because the team's judge changed.
const WITHOUT_A_VERDICT = [
  'requested',
  'superseded',
  'turned-off',
  'seed-failed',
  'replay-uncalibrated',
  'pattern-unmeasured',
  'judge-changed',
] as const satisfies readonly SearchCutShort[];

export const isWithoutAVerdict = (reason: SearchStopReason): boolean =>
  (WITHOUT_A_VERDICT as readonly SearchStopReason[]).includes(reason);

// Nobody waits for its result any more: a person stopped it, or Spotlight withdrew it as no pattern waits for it (both are kept as requested), its searches were turned off, or the search of a pattern took its place.
const WANTED_NO_MORE = [
  'requested',
  'turned-off',
  'superseded',
] as const satisfies readonly SearchCutShort[];

export const isWantedNoMore = (reason: SearchStopReason): boolean =>
  (WANTED_NO_MORE as readonly SearchStopReason[]).includes(reason);

const READ_OFF_THE_SEED = [
  'not-replay-provable',
  'pattern-unmeasured',
] as const satisfies readonly SearchCutShort[];

export const leavesSeedMeasuring = (reason: SearchStopReason): boolean =>
  (READ_OFF_THE_SEED as readonly SearchStopReason[]).includes(reason);
