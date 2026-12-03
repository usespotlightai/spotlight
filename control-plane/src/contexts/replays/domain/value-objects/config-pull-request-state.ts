export const CONFIG_PULL_REQUEST_STATES = [
  'opening',
  'blocked',
  'opened',
  'closing',
  'merged',
  'closed',
  'failed',
] as const;

export type ConfigPullRequestState =
  (typeof CONFIG_PULL_REQUEST_STATES)[number];

export const OPEN_CONFIG_PULL_REQUEST_STATES = [
  'opening',
  'blocked',
  'opened',
  'closing',
] as const satisfies readonly ConfigPullRequestState[];

export const CONFIG_PULL_REQUEST_CLOSE_REASONS = [
  'stale',
  'by-person',
  'canary-failed',
] as const;

export type ConfigPullRequestCloseReason =
  (typeof CONFIG_PULL_REQUEST_CLOSE_REASONS)[number];

export const CONFIG_PULL_REQUEST_ERRORS = [
  'no-source',
  'repository-unreachable',
  'file-missing',
  'file-unparsable',
  'block-not-found',
  'blocks-ambiguous',
  'computed-attribute',
  'base-changed',
  'live-changed',
  'edit-failed',
  'branch-taken',
  'file-unwritable',
  'github-error',
] as const;

export type ConfigPullRequestError =
  (typeof CONFIG_PULL_REQUEST_ERRORS)[number];

// Failures that come from the station's file as it is in the repository: the pick waits for the file to change rather than failing.
export const SOURCE_BLOCKED_ERRORS = [
  'file-missing',
  'file-unparsable',
  'block-not-found',
  'blocks-ambiguous',
  'base-changed',
] as const satisfies readonly ConfigPullRequestError[];
