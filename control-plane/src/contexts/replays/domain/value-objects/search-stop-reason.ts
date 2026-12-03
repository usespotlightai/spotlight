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
