// When does a routine come due next?
//
//   0 9 * * 1-5 in Luxembourg, on a Friday at noon  // → on Monday at 9:00 there, on a server anywhere
//   0 9 31 * *, on 31 January  // → on 31 March
//   30 2 * * * in Luxembourg, on the night the clocks go back  // → once, not twice
//   50 * * * * in Luxembourg, asked while it is still summer for the hour after  // → never at a time that has passed
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { itemAt } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { vi } from 'vitest';

import { nextTurnAfter } from './agent-routine-times';
import { noting, saying, seen } from './histories';

const MINUTE = 60_000;

const SCHEDULES = [
  '0 9 * * 1-5',
  '0 * * * *',
  '*/15 * * * *',
  '7,52 * * * *',
  '50 * * * *',
  '30 1 * * *',
  '0 2 * * *',
  '30 2 * * *',
  '15 2 * * 0',
  '0 3 * * *',
  '0 0 * * *',
  '30 0 * * *',
  '59 23 * * *',
  '0 9 1 * *',
  '0 9 29 * *',
  '0 9 30 * *',
  '0 9 31 * *',
  '0 9 29 2 *',
  '0 9 31 1,3,12 *',
  '0 9 * * 0',
  '0 9 * * 7',
  '0 9 13 * 5',
  '0 9 1-7 * 1',
  '20-40/10 8-18/5 * * 6',
  '0 4 1 1 *',
] as const;

// For each zone, moments at which something is about to happen there.
const ZONES = {
  UTC: ['2026-01-31T09:00:00Z', '2027-02-28T23:59:59Z', '2028-02-28T12:00:00Z'],
  'Europe/Luxembourg': [
    '2026-03-27T11:00:00Z',
    '2026-03-29T01:00:00Z',
    '2026-10-24T22:00:00Z',
    '2026-10-25T00:30:00Z',
    '2026-10-25T01:00:00Z',
    '2026-10-25T02:00:00Z',
  ],
  'America/New_York': [
    '2026-03-08T06:30:00Z',
    '2026-03-08T07:00:00Z',
    '2026-11-01T05:00:00Z',
    '2026-11-01T05:30:00Z',
    '2026-11-01T06:00:00Z',
    '2026-12-31T23:30:00Z',
  ],
  // Its clocks leap over midnight.
  'America/Havana': [
    '2026-03-08T04:30:00Z',
    '2026-03-08T05:00:00Z',
    '2026-11-01T04:00:00Z',
    '2026-11-01T05:00:00Z',
  ],
  'Asia/Kathmandu': ['2026-02-28T18:15:00Z', '2026-06-30T03:15:00Z'],
  // Where the clocks go back in April.
  'Australia/Sydney': [
    '2026-04-04T15:30:00Z',
    '2026-04-04T16:00:00Z',
    '2026-04-04T16:30:00Z',
    '2026-04-04T17:00:00Z',
    '2026-10-03T16:00:00Z',
  ],
  'America/Santiago': [
    '2026-04-05T02:30:00Z',
    '2026-04-05T03:00:00Z',
    '2026-04-05T04:00:00Z',
    '2026-09-06T04:00:00Z',
  ],
  // Its clocks move by half an hour.
  'Australia/Lord_Howe': [
    '2026-04-04T14:30:00Z',
    '2026-04-04T15:00:00Z',
    '2026-04-04T15:30:00Z',
    '2026-10-03T15:00:00Z',
    '2026-10-03T15:30:00Z',
  ],
  // Its clocks go back for Ramadan.
  'Africa/Casablanca': [
    '2026-02-15T01:00:00Z',
    '2026-02-15T02:00:00Z',
    '2026-02-15T03:00:00Z',
  ],
} as const;

type Zone = keyof typeof ZONES;

const SERVERS = ['UTC', 'America/New_York', 'Asia/Kathmandu'] as const;

// The library reads an hour that comes twice by the offset of the moment at which it is asked.
const SEASONS = {
  winter: '2027-01-04T12:00:00Z',
  summer: '2027-07-05T12:00:00Z',
} as const;

type Season = keyof typeof SEASONS;

interface History {
  readonly asked: Season;
  readonly cron: string;
  readonly zone: Zone;
  readonly server: (typeof SERVERS)[number];
  readonly from: string;
}

// Just before, at and after each moment, also within a minute.
const AROUND = [-90 * MINUTE, -30_500, -1, 0, 1, 20 * MINUTE] as const;

const HISTORIES: readonly History[] = Object.entries(ZONES).flatMap(
  ([zone, moments]) =>
    moments.flatMap((moment) =>
      AROUND.flatMap((around, place) =>
        SCHEDULES.flatMap((cron, at) =>
          (['winter', 'summer'] as const).map((asked) => ({
            asked,
            cron,
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion
            zone: zone as Zone,
            // Another server for each moment, so that each schedule meets them all.
            server: itemAt(SERVERS, (place + at) % SERVERS.length) ?? 'UTC',
            from: new Date(Date.parse(moment) + around).toISOString(),
          })),
        ),
      ),
    ),
);

const onServerIn = <T,>(zone: string, season: Season, work: () => T): T => {
  vi.stubEnv('TZ', zone);
  vi.useFakeTimers({ now: Date.parse(SEASONS[season]), toFake: ['Date'] });

  try {
    return work();
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
};

oracleProperty({
  id: 'agent-routine-times',
  law: {
    statement:
      'A routine comes due at the next time its five fields name on the clock of its own time zone, and never at a moment that has passed, whatever the season in which it is asked. With a date and a weekday, either will do. A time that the clocks leap over counts as soon as they have leapt. When the clocks go back, a routine that names its hours comes due once, and one for every hour comes due in both.',
    authority:
      '#1750: routines that started at the hour of the server’s time zone were a bug. The routine calendar spec: ‘takes the hours of the routine’s own time zone’. RoutineCalendar names it nextAfter. What happens to times that come twice or not at all is written down nowhere: the law says what the calendar does.',
    limits:
      'Left out are schedules that name both the hour that comes twice and the one after it, which come twice there, the end of Ramadan in Morocco, when a time that the clocks leap over comes an hour after it was named instead, and names such as mon.',
  },
  owns: [
    'src/contexts/agents/infrastructure/calendar/cron-routine-calendar.ts#CronRoutineCalendar.nextAfter',
  ],
  histories: HISTORIES,
  label: ({ cron, zone, server, from, asked }) =>
    `${cron} in ${zone} after ${from}, asked in ${asked} on a server in ${server}`,
  resolve: (history: History) => history,
  model: ({ cron, zone, from }) =>
    nextTurnAfter(cron, zone, new Date(from))?.toISOString() ?? null,
  driver: noting(({ cron, zone, server, from, asked }, observe) => {
    observe(
      'due',
      onServerIn(server, asked, () =>
        new CronRoutineCalendar()
          .nextAfter(cron, zone, new Date(from))
          .toISOString(),
      ),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'due',
      'it comes due at the next time it names',
      seen(observations, 'due'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'an hour late',
      law: 'it comes due at the next time it names',
      history: { enumerated: 0 },
      corrupt: saying('due', '2026-02-02T10:00:00.000Z'),
    },
  ],
});
