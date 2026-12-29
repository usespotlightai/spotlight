import type { HarnessFailuresPort } from '@runs/application/ports/harness-failures.port';

// What a harness says when its model provider turned the account away at a usage limit. Claude Code says "You've hit your 5-hour limit" or "Claude AI usage limit reached", or relays the API's rate_limit_error.
const SAYINGS: readonly RegExp[] = [
  /\b(?:usage|rate|5-hour|weekly|session|daily) limit\b/i,
  /\bhit your (?:[\w-]+ )?limit\b/i,
  /\brate_limit_error\b/i,
];

// What a harness says when its model provider turned the runner's credential away. Claude Code relays the API's 401 "Invalid bearer token" or authentication_error, says "Invalid API key · Please run /login" or "OAuth token has expired"; other harnesses say 401 Unauthorized. Git's own "Authentication failed for '…'" and "HTTP 401" are a forge token, not the provider's, so they stay the agent's.
const REJECTIONS: readonly RegExp[] = [
  /\b(?:api error|status)[: ]*401\b/i,
  /\b401 unauthori[sz]ed\b/i,
  /\bauthentication_error\b/i,
  /\binvalid (?:bearer token|api[ _-]?key|x-api-key|access token|oauth token)\b/i,
  /\boauth token (?:has )?expired\b/i,
  /\bauthentication required\b(?! for )/i,
  /\bfailed to authenticate\b/i,
  /\bplease run \/login\b/i,
];

// What egress answers a sandbox that Spotlight does not authorize (data-plane/egress/serve). A harness relays it from the request to its model provider.
const TURNED_AWAY = /\begress does not know this sandbox\b/i;

const DAY_MS = 24 * 60 * 60_000;

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

// Claude Code says "resets 2:20pm (UTC)", "resets 3am (Europe/London)" or "resets Dec 12, 3pm (UTC)", and an older one "usage limit reached|<epoch seconds>".
const RESETS =
  /\bresets (?:([A-Za-z]{3})[a-z]* (\d{1,2}),? )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([^)]+)\)/i;
const EPOCH = /\blimit reached\|(\d{9,11})\b/i;

// How far the zone's wall clock is ahead of UTC at that instant, or null for a zone Intl does not know.
const offsetIn = (zone: string, at: number): number | null => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(new Date(at));
    const partOf = (type: Intl.DateTimeFormatPartTypes): number =>
      Number(parts.find((each) => each.type === type)?.value ?? 0);
    const local = Date.UTC(
      partOf('year'),
      partOf('month') - 1,
      partOf('day'),
      partOf('hour'),
      partOf('minute'),
      partOf('second'),
    );

    return local - Math.floor(at / 1000) * 1000;
  } catch {
    return null;
  }
};

// The instant that the wall-clock time reads in the zone.
const instantIn = (zone: string, wall: number): number | null => {
  const offset = offsetIn(zone, wall);

  if (offset === null) {
    return null;
  }

  const guess = wall - offset;
  const settled = offsetIn(zone, guess);

  return settled === null ? null : wall - settled;
};

const wallOf = (zone: string, at: number): Date | null => {
  const offset = offsetIn(zone, at);

  return offset === null ? null : new Date(at + offset);
};

const nextYear = (wall: number): number => {
  const at = new Date(wall);

  at.setUTCFullYear(at.getUTCFullYear() + 1);

  return at.getTime();
};

const hoursOf = (hour: string, half: string): number =>
  (Number(hour) % 12) + (half.toLowerCase() === 'pm' ? 12 : 0);

const resetIn = (said: RegExpExecArray, now: Date): Date | null => {
  const [
    ,
    month = '',
    day = '',
    hour = '',
    minute = '0',
    half = '',
    named = '',
  ] = said;
  const zone = named.trim();
  const today = wallOf(zone, now.getTime());
  const monthAt = MONTHS.indexOf(month.toLowerCase());

  if (!today || (month !== '' && monthAt === -1)) {
    return null;
  }

  const wall = Date.UTC(
    today.getUTCFullYear(),
    month === '' ? today.getUTCMonth() : monthAt,
    day === '' ? today.getUTCDate() : Number(day),
    hoursOf(hour, half),
    Number(minute),
  );
  const at = instantIn(zone, wall);

  if (at === null) {
    return null;
  }

  if (at > now.getTime()) {
    return new Date(at);
  }

  // A time with no date that passed today is tomorrow's; a date that passed this year is next year's.
  const next =
    month === ''
      ? instantIn(zone, wall + DAY_MS)
      : instantIn(zone, nextYear(wall));

  return next === null ? null : new Date(next);
};

export class HarnessFailures implements HarnessFailuresPort {
  showsAUsageLimit(message: string): boolean {
    return SAYINGS.some((each) => each.test(message));
  }

  showsARejectedCredential(message: string): boolean {
    return REJECTIONS.some((each) => each.test(message));
  }

  showsARefusalByEgress(message: string): boolean {
    return TURNED_AWAY.test(message);
  }

  usageLimitResetIn(message: string, now: Date): Date | null {
    const seconds = EPOCH.exec(message)?.[1] ?? '';

    if (seconds !== '') {
      return new Date(Number(seconds) * 1000);
    }

    const said = RESETS.exec(message);

    return said ? resetIn(said, now) : null;
  }
}
