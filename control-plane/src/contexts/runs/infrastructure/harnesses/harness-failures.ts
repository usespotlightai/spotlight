import type { HarnessFailuresPort } from '@runs/application/ports/harness-failures.port';

// What a harness says when its model provider turned the account away at a usage limit. Claude Code says "You've hit your 5-hour limit" or "Claude AI usage limit reached", or relays the API's rate_limit_error.
const SAYINGS: readonly RegExp[] = [
  /\b(?:usage|rate|5-hour|weekly|session|daily) limit\b/i,
  /\bhit your (?:[\w-]+ )?limit\b/i,
  /\brate_limit_error\b/i,
];

export class HarnessFailures implements HarnessFailuresPort {
  showsAUsageLimit(message: string): boolean {
    return SAYINGS.some((each) => each.test(message));
  }
}
