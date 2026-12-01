import { nonEmpty } from '@shared-kernel/domain/non-empty';

// A harness account that hit its usage limit: its runs can do nothing until the limit resets, so Spotlight holds them until then instead of failing them.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// How long Spotlight holds runs when the harness names no reset time: long enough not to retry against the same limit at once.
export const USAGE_LIMIT_HOLD_WITHOUT_RESET_MS = HOUR_MS;

// No harness limit lasts longer than a week, so a reset further away than this is a misreading.
const LONGEST_HOLD_MS = 8 * DAY_MS;

// Claude Code says "You've hit your weekly limit · resets 3pm (UTC)", "5-hour limit reached ∙ resets 2am", "Claude usage limit reached. Your limit will reset at 3pm (Europe/London)", or, from the SDK, "Claude AI usage limit reached|1764514800". A rate limit (429) passes on its own and is not one.
// The harness error starts with these words. Text that only quotes them later, such as an agent's own words, is not a usage limit.
const LIMIT_HIT =
  /^(?:you(?:'|’)ve hit your (?:[\w-]+ ){0,3}limit|(?:claude(?: ai)? )?(?:(?:usage|weekly|session|daily|monthly|5-hour|opus|sonnet) ){1,2}limit (?:reached|hit))\b/i;

// What the runner and the harness put in front of the harness error: the ACP method that failed ("session/prompt: "), and the JSON-RPC or SDK error prefixes ("Internal error: ", "API Error: ").
const HARNESS_ERROR_PREFIX =
  /^(?:[a-z_]+\/[a-z_]+:\s*)?(?:(?:internal error|api error|error):\s*)*/i;

// A harness error is one short line. Longer text, or text on more than one line, is not one.
const LONGEST_HARNESS_ERROR = 400;

const EPOCH_RESET = /usage limit reached\|(\d{10,13})\b/i;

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
] as const;

const WALL_RESET =
  /\breset(?:s)?\s+(?:at\s+|on\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:\(([^)]+)\))?/i;

interface WallTime {
  readonly month: number | null;
  readonly day: number | null;
  readonly hour: number;
  readonly minute: number;
  readonly zone: string;
}

const knownZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

// The wall clock in a zone at an instant, as if that wall clock were UTC.
const wallClockMs = (at: number, zone: string): number => {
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
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((each) => each.type === type)?.value ?? 0);

  return Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
};

// The instant at which a zone's wall clock shows the given time.
const instantOf = (wall: number, zone: string): number => {
  const first = wall - (wallClockMs(wall, zone) - wall);

  return wall - (wallClockMs(first, zone) - first);
};

const wallTimeIn = (detail: string): WallTime | null => {
  const match = WALL_RESET.exec(detail);

  if (!match) {
    return null;
  }

  // Groups the time does not have are undefined.
  const groups: readonly (string | undefined)[] = match.slice(1);
  const [monthName, day, hourText, minuteText, meridiem, zoneText] = groups;
  const month = nonEmpty(monthName)
    ? MONTHS.findIndex((each) => each === monthName.toLowerCase())
    : null;
  let hour = Number(hourText);
  const minute = nonEmpty(minuteText) ? Number(minuteText) : 0;

  if (month === -1 || minute > 59) {
    return null;
  }

  if (nonEmpty(meridiem)) {
    if (hour < 1 || hour > 12) {
      return null;
    }
    hour = (hour % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
  } else if (!nonEmpty(minuteText) || hour > 23) {
    // A bare number without am, pm or minutes is not a time.
    return null;
  }

  const named = zoneText?.trim();
  const zone = nonEmpty(named) ? named : 'UTC';

  return knownZone(zone)
    ? { month, day: nonEmpty(day) ? Number(day) : null, hour, minute, zone }
    : null;
};

// The first time after now that the wall time comes round.
const nextOccurrence = (wall: WallTime, now: Date): Date => {
  const today = new Date(wallClockMs(now.getTime(), wall.zone));
  const year = today.getUTCFullYear();

  if (wall.month !== null && wall.day !== null) {
    for (const each of [year, year + 1]) {
      const at = instantOf(
        Date.UTC(each, wall.month, wall.day, wall.hour, wall.minute),
        wall.zone,
      );

      if (at > now.getTime()) {
        return new Date(at);
      }
    }
  }

  for (let days = 0; days <= 1; days++) {
    const at = instantOf(
      Date.UTC(
        year,
        today.getUTCMonth(),
        today.getUTCDate() + days,
        wall.hour,
        wall.minute,
      ),
      wall.zone,
    );

    if (at > now.getTime()) {
      return new Date(at);
    }
  }

  return new Date(now.getTime() + DAY_MS);
};

const epochResetIn = (detail: string): Date | null => {
  const match = EPOCH_RESET.exec(detail);

  if (!match) {
    return null;
  }

  const value = Number(match[1]);

  return new Date(match[1].length > 10 ? value : value * 1000);
};

// The harness error without the prefixes in front of it, or null when the detail is not one short line.
const harnessErrorIn = (detail: string): string | null => {
  const error = detail.trim().replace(HARNESS_ERROR_PREFIX, '').trim();

  return nonEmpty(error) &&
    error.length <= LONGEST_HARNESS_ERROR &&
    !/[\r\n]/.test(error)
    ? error
    : null;
};

const messageOf = (error: string): string =>
  error.replace(EPOCH_RESET, 'usage limit reached').trim();

export class UsageLimit {
  private constructor(
    // What the harness said, without the error prefix.
    readonly message: string,
    // When the limit resets, as the harness said, or a short hold when it said nothing usable.
    readonly resetsAt: Date,
    // Whether the harness named the reset time.
    readonly resetKnown: boolean,
  ) {}

  static rehydrate(input: {
    readonly message: string;
    readonly resetsAt: Date;
    readonly resetKnown: boolean;
  }): UsageLimit {
    return new UsageLimit(input.message, input.resetsAt, input.resetKnown);
  }

  // The usage limit that the harness error of a failed turn reports, or null when it reports none. Only an error that starts with the limit counts.
  static foundIn(
    detail: string | null | undefined,
    now: Date,
  ): UsageLimit | null {
    const error = nonEmpty(detail) ? harnessErrorIn(detail) : null;

    if (error === null || !LIMIT_HIT.test(error)) {
      return null;
    }

    const wall = wallTimeIn(error);
    const named =
      epochResetIn(error) ?? (wall ? nextOccurrence(wall, now) : null);
    const usable =
      named !== null &&
      named.getTime() > now.getTime() &&
      named.getTime() - now.getTime() <= LONGEST_HOLD_MS;

    return new UsageLimit(
      messageOf(error),
      usable
        ? named
        : new Date(now.getTime() + USAGE_LIMIT_HOLD_WITHOUT_RESET_MS),
      usable,
    );
  }
}
