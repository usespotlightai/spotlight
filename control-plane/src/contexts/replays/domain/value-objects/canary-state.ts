export const CANARY_STATES = [
  'running',
  'passed',
  'failed',
  'inconclusive',
  'stopped',
] as const;

export type CanaryState = (typeof CANARY_STATES)[number];

// Why a canary ended: it was clear either way, its window ran out, or something ended it before it was clear.
export const CANARY_ENDINGS = [
  'no-worse',
  'worse',
  'costlier',
  'window-ended',
  'stopped-by-person',
  'pull-request-merged',
  'pull-request-closed',
  'live-changed',
  'canary-off',
] as const;

export type CanaryEnding = (typeof CANARY_ENDINGS)[number];

export const CANARY_PASSES = ['suggest', 'merge'] as const;

export type CanaryPass = (typeof CANARY_PASSES)[number];

export const CANARY_SHARE_RANGE = { least: 0.2, most: 0.5 } as const;
