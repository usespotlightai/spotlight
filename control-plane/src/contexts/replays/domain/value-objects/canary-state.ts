export const CANARY_STATES = [
  'running',
  'passed',
  'failed',
  'inconclusive',
  'stopped',
] as const;

export type CanaryState = (typeof CANARY_STATES)[number];

// Why a canary ended: it was clear either way, its window ran out, or something ended it before it was clear.
// Improved is a pass held at high confidence, likely-improved one at medium confidence. Pattern-unclear: the window ended without the pattern going down significantly, which a fix that only cuts part of it often does at a station's volume.
export const CANARY_ENDINGS = [
  'no-worse',
  'improved',
  'likely-improved',
  'pattern-unclear',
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

// A pass a line wrote; lines checks it against CANARY_PASSES when the line is applied, so one it no longer takes only suggests.
export const canaryPassOf = (written: string): CanaryPass =>
  CANARY_PASSES.find((each) => each === written) ?? 'suggest';

export const CANARY_SHARE_RANGE = { least: 0.2, most: 0.5 } as const;

// What a canary has to show to pass: that the pattern its search was asked for went down on the pattern's own signal, or, without that signal, only that the config is no worse than live.
export const CANARY_AIMS = ['pattern', 'no-worse'] as const;

export type CanaryAim = (typeof CANARY_AIMS)[number];

export type CanaryConfidence = 'high' | 'medium';
