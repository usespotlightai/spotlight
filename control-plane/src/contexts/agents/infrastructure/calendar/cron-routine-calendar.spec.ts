import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { afterEach, describe, expect, it, vi } from 'vitest';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// A quarter of an hour after a turn, as a routine asks.
const QUARTER = 15 * MINUTE - 1;

const WINTER = Date.parse('2027-01-04T12:00:00Z');
const SUMMER = Date.parse('2027-07-05T12:00:00Z');

const CRONS = [
  '*/15 * * * *',
  '50 * * * *',
  '30 0-4 * * *',
  '30 1 * * *',
  '30 2 * * *',
];

interface Move {
  readonly at: number;
  readonly from: string;
  readonly to: string;
}

const offsetIn = (zone: string) => {
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    timeZoneName: 'longOffset',
  });

  return (moment: number): string =>
    clock.formatToParts(moment).find(({ type }) => type === 'timeZoneName')
      ?.value ?? '';
};

// The hours of 2026 and 2027 before which its clocks move.
const movesOf = (zone: string): readonly Move[] => {
  const offsetAt = offsetIn(zone);
  const end = Date.UTC(2028, 0, 1);
  const moves: Move[] = [];

  for (let day = Date.UTC(2026, 0, 1); day < end; day += DAY) {
    if (offsetAt(day) !== offsetAt(day + DAY)) {
      let at = day + HOUR;

      while (offsetAt(at) === offsetAt(day)) {
        at += HOUR;
      }

      moves.push({ at, from: offsetAt(day), to: offsetAt(at) });
    }
  }

  return moves;
};

// Every zone there is, but only one of those whose clocks move alike.
const ZONES = [
  ...new Map(
    Intl.supportedValuesOf('timeZone')
      .map((zone) => ({ zone, moves: movesOf(zone) }))
      .filter(({ moves }) => moves.length > 0)
      .map((each) => [JSON.stringify(each.moves), each]),
  ).values(),
];

describe('CronRoutineCalendar', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each(['UTC', 'Europe/Luxembourg', 'America/New_York'])(
    'takes the hours of the routine’s own time zone on a server in %s',
    (server) => {
      vi.stubEnv('TZ', server);
      const calendar = new CronRoutineCalendar();

      expect(
        ['2026-01-05T12:00:00Z', '2026-07-06T12:00:00Z'].map((from) =>
          calendar
            .nextAfter('0 9 * * 1-5', 'Europe/Luxembourg', new Date(from))
            .toISOString(),
        ),
      ).toEqual(['2026-01-06T08:00:00.000Z', '2026-07-07T07:00:00.000Z']);
    },
  );

  it.each(ZONES)(
    'answers with a later time when the clocks move, whenever it is asked, as in $zone',
    ({ zone, moves }) => {
      const calendar = new CronRoutineCalendar();
      const askedAt = (now: number, cron: string, from: number): number => {
        vi.setSystemTime(now);

        return calendar.nextAfter(cron, zone, new Date(from)).getTime();
      };
      const wrong: string[] = [];

      vi.useFakeTimers({ toFake: ['Date'] });

      for (const { at } of moves) {
        for (let from = at - 2 * HOUR; from <= at + 2 * HOUR; from += QUARTER) {
          for (const cron of CRONS) {
            const due = askedAt(from, cron, from);

            if (
              due <= from ||
              askedAt(WINTER, cron, from) !== due ||
              askedAt(SUMMER, cron, from) !== due
            ) {
              wrong.push(`${cron} after ${new Date(from).toISOString()}`);
            }
          }
        }
      }

      expect(wrong).toEqual([]);
    },
  );
});
