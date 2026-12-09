// What a harness says when its model provider turned the account away at a usage limit: the account's state, not the run's work.
const SAYINGS: readonly RegExp[] = [
  /\b(?:usage|rate|5-hour|weekly|session|daily) limit\b/i,
  /\bhit your (?:[\w-]+ )?limit\b/i,
  /\brate_limit_error\b/i,
];

export const showsAUsageLimit = (detail: string | null): boolean =>
  detail !== null && SAYINGS.some((each) => each.test(detail));
