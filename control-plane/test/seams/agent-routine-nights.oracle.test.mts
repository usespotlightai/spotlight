// The clocks move tonight. When does a routine take its turns, one after the other?
//
//   50 * * * * in Luxembourg, when they go back    // → once an hour, also in the hour that comes twice
//   50 2 * * * in Luxembourg, when they go back    // → once, at the first 2:50
//   */10 * * * * anywhere    // → at least 15 minutes apart
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { firstOf } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { vi } from 'vitest';

import { turnsBetween } from './agent-routine-times';
import { noting, saying, seen } from './histories';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const SCHEDULES = [
  '*/10 * * * *',
  '*/15 * * * *',
  '*/20 * * * *',
  '0 * * * *',
  '30 * * * *',
  '50 * * * *',
  '5,55 * * * *',
  '0 0-23 * * *',
  '0 1-5 * * *',
  '*/20 1-3 * * *',
  '30 1 * * *',
  '50 1 * * *',
  '59 1 * * *',
  '0 2 * * *',
  '30 2 * * *',
  '50 2 * * *',
  '40,50 2 * * *',
  '50,55 2 * * *',
  '*/10 2 * * *',
  '0 9 * * *',
] as const;

// The moments at which the clocks move.
const NIGHTS = {
  'Europe/Luxembourg': ['2026-03-29T01:00:00Z', '2026-10-25T01:00:00Z'],
  'America/New_York': ['2026-03-08T07:00:00Z', '2026-11-01T06:00:00Z'],
  'America/Havana': ['2026-11-01T05:00:00Z'],
  'Australia/Sydney': ['2026-04-04T16:00:00Z', '2026-10-03T16:00:00Z'],
  'Australia/Lord_Howe': ['2026-04-04T15:00:00Z'],
  'Africa/Casablanca': ['2026-02-15T02:00:00Z'],
} as const;

interface History {
  readonly cron: string;
  readonly zone: string;
  readonly night: string;
  // How long after it was due a server takes each turn.
  readonly seconds: number;
}

const HISTORIES: readonly History[] = Object.entries(NIGHTS).flatMap(
  ([zone, nights]) =>
    nights.flatMap((night) =>
      SCHEDULES.flatMap((cron) =>
        [0, 2, 720].map((seconds) => ({ cron, zone, night, seconds })),
      ),
    ),
);

const nightOf = ({ night }: History) => ({
  from: Date.parse(night) - 6 * HOUR,
  until: Date.parse(night) + 30 * HOUR,
});

const mustTake = (history: History): readonly string[] => {
  const { from, until } = nightOf(history);
  const named = turnsBetween(history.cron, history.zone, from, until);
  const taken: number[] = [];

  for (let next = firstOf(named); next !== undefined;) {
    const due = next;

    taken.push(due);
    next = named.find(
      (at) => at >= due + 15 * MINUTE && at > due + history.seconds * 1000,
    );
  }

  return taken.map((at) => new Date(at).toISOString());
};

// Enough to see that it goes wrong. Without a fix it would have no end.
const MOST = 200;

const takes = (history: History): readonly string[] => {
  const { from, until } = nightOf(history);
  const calendar = new CronRoutineCalendar();
  const schedule = RoutineSchedule.repeating(
    history.cron,
    history.zone,
    calendar,
  );
  const taken: string[] = [];

  try {
    vi.useFakeTimers({ now: from, toFake: ['Date'] });

    let due = schedule.firstDueAt(new Date(from), calendar);

    while (due && due.getTime() <= until && taken.length < MOST) {
      const now = Math.max(Date.now(), due.getTime() + history.seconds * 1000);

      taken.push(due.toISOString());
      vi.setSystemTime(now);
      due = schedule.nextDueAt(due, new Date(now), calendar);
    }
  } finally {
    vi.useRealTimers();
  }

  return taken;
};

oracleProperty({
  id: 'agent-routine-nights',
  law: {
    statement:
      'In a night in which the clocks move, a routine takes its turns at the times it names, at least 15 minutes apart, and none twice. One for every hour takes them also in the hour that comes twice, and one that names its hours takes them only the first time. A turn that a server takes a little late changes nothing about the times that follow, but for those that have passed.',
    authority:
      'RoutineSchedule.nextDueAt: ‘It skips those missed since, and leaves 15 minutes between two.’ RoutineCalendar.nextAfter: ‘Always later than the moment it is asked for.’ That an hour that comes twice counts once for a routine that names its hours is what the calendar does; nobody wrote it down.',
    limits:
      'A server is at most 12 minutes late. After an outage over the whole first hour, a routine that names it takes its next turn in the second.',
  },
  owns: [
    'src/contexts/agents/domain/value-objects/routine-schedule.vo.ts#RoutineSchedule.firstDueAt',
    'src/contexts/agents/domain/value-objects/routine-schedule.vo.ts#RoutineSchedule.nextDueAt',
  ],
  histories: HISTORIES,
  label: ({ cron, zone, night, seconds }) =>
    `${cron} in ${zone} around ${night}, taken ${seconds} seconds late`,
  resolve: (history: History) => history,
  model: mustTake,
  driver: noting((history, observe) => {
    observe('turns', takes(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'turns',
      'it takes the turns it names, each once',
      seen(observations, 'turns'),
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
      name: 'it takes none',
      law: 'it takes the turns it names, each once',
      history: { enumerated: 0 },
      corrupt: saying('turns', []),
    },
  ],
});
