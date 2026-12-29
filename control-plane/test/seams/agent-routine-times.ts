// The times that five cron fields name, worked out from the days of a calendar. No cron library is asked.
//
//   30 2 * * * in Luxembourg, 28 March 2026  // → 01:30 UTC
//   the day after, on which 02:30 does not exist  // → 01:00 UTC, when the clocks have moved
//   25 October 2026, on which 02:30 comes twice  // → 00:30 UTC, and 01:30 UTC is its second time

import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const clocks = new Map<string, Intl.DateTimeFormat>();

const clockOf = (zone: string): Intl.DateTimeFormat => {
  const known =
    clocks.get(zone) ??
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });

  clocks.set(zone, known);

  return known;
};

// What a clock on the wall says at that moment, as if it were in UTC.
const wallAt = (zone: string, moment: number): number => {
  const said = new Map(
    clockOf(zone)
      .formatToParts(moment)
      .map((part) => [part.type, Number(part.value)]),
  );
  const read = (part: Intl.DateTimeFormatPartTypes): number =>
    said.get(part) ?? 0;

  return Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
  );
};

interface Named {
  // It names every value, so it sets no limit.
  readonly any: boolean;
  readonly values: ReadonlySet<number>;
}

const named = (field: string, low: number, high: number): Named => {
  const values = new Set<number>();

  for (const part of field.split(',')) {
    const [range = '', ...steps] = part.split('/');
    const step = firstOf(steps);
    const [first = '', ...rest] = range.split('-');
    const last = firstOf(rest);
    const from = range === '*' ? low : Number(first);
    // 5 is one value, and 5/10 goes on to the end.
    const alone = range === '*' || nonEmpty(step) ? high : from;
    const until = nonEmpty(last) ? Number(last) : alone;

    for (let value = from; value <= until; value += Number(step ?? 1)) {
      values.add(value);
    }
  }

  return { any: field === '*', values };
};

interface Turn {
  readonly at: number;
  // The clocks went back, and showed this time before.
  readonly again: boolean;
}

// When the wall shows it: never, once or twice. A time that the clocks leap over counts when they have leapt.
const momentsOf = (zone: string, wall: number): readonly Turn[] => {
  const before = wallAt(zone, wall - DAY) - (wall - DAY);
  const after = wallAt(zone, wall + DAY) - (wall + DAY);
  const shown = [...new Set([before, after])]
    .map((offset) => wall - offset)
    .filter((moment) => wallAt(zone, moment) === wall)
    .sort((a, b) => a - b);

  if (shown.length > 0) {
    return shown.map((at, place) => ({ at, again: place > 0 }));
  }

  let leapt = wall - after;

  while (wallAt(zone, leapt) < wall) {
    leapt += MINUTE;
  }

  while (wallAt(zone, leapt - MINUTE) > wall) {
    leapt -= MINUTE;
  }

  return [{ at: leapt, again: false }];
};

const turnsOnDay = (
  [minutes = '', hours = '', dates = '', months = '', weekdays = '']: string[],
  zone: string,
  day: number,
): readonly Turn[] => {
  const today = new Date(day);
  const date = named(dates, 1, 31);
  const weekday = named(weekdays, 0, 7);
  const onDate = date.values.has(today.getUTCDate());
  const onWeekday =
    weekday.values.has(today.getUTCDay()) ||
    (today.getUTCDay() === 0 && weekday.values.has(7));
  // With both a date and a weekday, either will do.
  const isDay =
    date.any || weekday.any ? onDate && onWeekday : onDate || onWeekday;

  if (!isDay || !named(months, 1, 12).values.has(today.getUTCMonth() + 1)) {
    return [];
  }

  return [...named(hours, 0, 23).values].flatMap((hour) =>
    [...named(minutes, 0, 59).values].flatMap((minute) =>
      momentsOf(zone, day + (hour * 60 + minute) * MINUTE),
    ),
  );
};

const namesEveryHour = (cron: string): boolean =>
  named(cron.split(' ')[1] ?? '', 0, 23).values.size === 24;

// Whether the clocks have already gone back when it begins to wait.
const wentBackBefore = (zone: string, from: number): boolean =>
  wallAt(zone, from) - from <
  wallAt(zone, from - 3 * 60 * MINUTE) - (from - 3 * 60 * MINUTE);

/**
 * The next time after a moment. One that names every hour comes in both hours when the clocks go back. One that names
 * its hours comes in the first, unless it begins to wait in the second.
 */
export const nextTurnAfter = (
  cron: string,
  zone: string,
  from: Date,
): Date | null => {
  const fields = cron.split(' ');
  const everyHour = namesEveryHour(cron);
  const today = Math.floor(wallAt(zone, from.getTime()) / DAY) * DAY;
  const counts = ({ at, again }: Turn): boolean =>
    at > from.getTime() &&
    (!again || everyHour || wentBackBefore(zone, from.getTime()));

  // Nine years hold a leap day on every weekday but the rarest, and each date that exists.
  for (let day = 0; day < 9 * 366; day += 1) {
    const next = firstOf(
      turnsOnDay(fields, zone, today + day * DAY)
        .filter(counts)
        .sort((a, b) => a.at - b.at),
    );

    if (next) {
      return new Date(next.at);
    }
  }

  return null;
};

/** Every time it names after a moment and until another. One that names its hours leaves out the second time of each. */
export const turnsBetween = (
  cron: string,
  zone: string,
  from: number,
  until: number,
): readonly number[] => {
  const turns: number[] = [];

  for (
    let day = Math.floor(wallAt(zone, from) / DAY) * DAY;
    day <= until + DAY;
    day += DAY
  ) {
    turns.push(
      ...turnsOnDay(cron.split(' '), zone, day)
        .filter(({ again }) => !again || namesEveryHour(cron))
        .map(({ at }) => at),
    );
  }

  return [...new Set(turns)]
    .filter((at) => at > from && at <= until)
    .sort((a, b) => a - b);
};
