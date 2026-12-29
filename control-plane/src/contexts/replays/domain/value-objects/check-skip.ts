const CHECK_SKIPS = [
  'no-base',
  'no-checkout',
  'checkout-failed',
  'setup-failed',
  'working-copy-failed',
  'out-of-time',
  'no-image',
  'provision-failed',
  'queue-timeout',
  'content-left-out',
  'secret-redacted',
  'skipped',
  'not-generated',
  'no-check-asked',
  'result-lost',
] as const;

export type CheckSkip = (typeof CHECK_SKIPS)[number];

export const NOT_GENERATED: CheckSkip = 'not-generated';

export const NO_CHECK_ASKED: CheckSkip = 'no-check-asked';

// The checks ran, but Spotlight lost what they found.
export const RESULT_LOST: CheckSkip = 'result-lost';

const SKIPPED: CheckSkip = 'skipped';

const NO_RUNNER: readonly CheckSkip[] = ['queue-timeout', 'provision-failed'];

export const forWantOfARunner = (skip: string | null): boolean =>
  NO_RUNNER.some((each) => each === skip);

const isCheckSkip = (raw: string): raw is CheckSkip =>
  (CHECK_SKIPS as readonly string[]).includes(raw);

export const checkSkipOf = (raw: string | null): CheckSkip =>
  raw !== null && isCheckSkip(raw) ? raw : SKIPPED;
