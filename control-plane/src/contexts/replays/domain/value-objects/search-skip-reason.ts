export const SEARCH_SKIP_REASONS = [
  'no-agent',
  'set-too-small',
  'no-fresh-held-out',
  'ceiling-too-low',
  'noisy',
  'judge-unstable',
  'flaky-checks',
  'no-headroom',
  'replay-off-live',
  'replay-uncalibrated',
  'calibrating',
  'monthly-ceiling',
  'pull-request-open',
  'cooldown',
  'control-underpowered',
  'source-drifted',
  'awaiting-live-runs',
] as const;

export type SearchSkipReason = (typeof SEARCH_SKIP_REASONS)[number];

const TRANSIENT_SKIP_REASONS = [
  'cooldown',
  'pull-request-open',
  'set-too-small',
  'no-fresh-held-out',
  'monthly-ceiling',
  'no-headroom',
  'calibrating',
  'awaiting-live-runs',
] as const satisfies readonly SearchSkipReason[];

export type LastingSkipReason = Exclude<
  SearchSkipReason,
  (typeof TRANSIENT_SKIP_REASONS)[number]
>;

const isTransientSkip = (reason: SearchSkipReason): boolean =>
  (TRANSIENT_SKIP_REASONS as readonly SearchSkipReason[]).includes(reason);

export const isLastingSkip = (
  reason: SearchSkipReason,
): reason is LastingSkipReason => !isTransientSkip(reason);

const SET_WAITING_SKIP_REASONS = [
  'set-too-small',
  'no-fresh-held-out',
  'replay-uncalibrated',
] as const satisfies readonly SearchSkipReason[];

export const waitsOnSetTasks = (reason: SearchSkipReason): boolean =>
  (SET_WAITING_SKIP_REASONS as readonly SearchSkipReason[]).includes(reason);
