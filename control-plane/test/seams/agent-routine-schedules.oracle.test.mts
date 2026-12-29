// Which schedules can a routine have?
//
//   0 8 * * 1-5 in Europe/Luxembourg    // → that one
//   0 8 * * in UTC, or 0 0 30 2 *, which names no day    // → refused
//   0 8 * * * in Mars/Base, or in a zone without a name    // → refused, in the app and in Terraform
import { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import { InvalidRoutineError } from '@agents/domain/exceptions/invalid-routine.error';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const FIELDS = {
  minute: {
    can: ['0', '*/20', '59', '5,10-15'],
    cannot: ['60', '-1', 'x', '9-5', '*/0'],
  },
  hour: { can: ['8', '*', '0-23/2'], cannot: ['24', '8.5'] },
  date: { can: ['*', '31'], cannot: ['0', '32'] },
  month: { can: ['*', '2'], cannot: ['0', '13'] },
  weekday: { can: ['*', '1-5', '7'], cannot: ['8'] },
} as const;

type Field = keyof typeof FIELDS;

const every = (field: Field): readonly string[] => [
  ...FIELDS[field].can,
  ...FIELDS[field].cannot,
];

const can = (field: Field, value: string): boolean =>
  FIELDS[field].can.some((each) => each === value);

const WRITTEN: readonly History[] = every('minute').flatMap((minute) =>
  every('hour').flatMap((hour) =>
    every('date').flatMap((date) =>
      every('month').flatMap((month) =>
        every('weekday').map((weekday) => ({
          cron: [minute, hour, date, month, weekday].join(' '),
          zone: null,
          inZone: true,
          good:
            can('minute', minute) &&
            can('hour', hour) &&
            can('date', date) &&
            can('month', month) &&
            can('weekday', weekday) &&
            // There is no 31 February.
            !(date === '31' && month === '2' && weekday === '*'),
        })),
      ),
    ),
  ),
);

const MISSHAPEN = [
  '',
  'soon',
  '@daily',
  '0 8 * *',
  '0 0 8 * * *',
  '0 8 * * * *',
  '0 0 30 2 *',
  '0 0 31 4,6 *',
] as const;

interface History {
  readonly cron: string;
  // Null when nobody said: UTC.
  readonly zone: string | null;
  // Whether it can be, and names a time in some year.
  readonly good: boolean;
  // Whether there is such a zone. A follow-up needs no more.
  readonly inZone: boolean;
}

const HISTORIES: readonly History[] = [
  ...WRITTEN,
  ...MISSHAPEN.map((cron) => ({
    cron,
    zone: 'UTC',
    good: false,
    inZone: true,
  })),
  ...(
    [
      ['Europe/Luxembourg', true],
      ['America/Havana', true],
      [' UTC ', true],
      ['', false],
      ['  ', false],
      ['Mars/Base', false],
      ['Luxembourg time', false],
    ] as const
  ).map(([zone, good]) => ({ cron: '0 8 * * 1-5', zone, good, inZone: good })),
];

const written = (make: () => { readonly value: unknown }): unknown => {
  try {
    return make().value;
  } catch (error) {
    if (
      error instanceof InvalidRoutineError ||
      error instanceof InvalidAgentError
    ) {
      return 'refused';
    }

    throw error;
  }
};

oracleProperty({
  id: 'agent-routine-schedules',
  law: {
    statement:
      'A routine has a schedule of exactly five cron fields, each within its range, that names a day which exists, in a time zone that exists, or in UTC when nobody said one. An empty zone is none that exists; one that was stored before that counts as UTC. Every other one is refused, in the app and in Terraform alike. A follow-up in a time zone that does not exist is refused too.',
    authority:
      'InvalidRoutineError: ‘isn’t a valid schedule. Use five cron fields, as in 0 8 * * 1-5’, ‘isn’t a known time zone. Use a name such as Europe/Luxembourg’. The route: ‘The time zone of the person. UTC when left out’.',
    limits: 'Names such as mon and jan are not asked for.',
  },
  owns: [
    'src/contexts/agents/domain/value-objects/routine-schedule.vo.ts#RoutineSchedule.repeating',
    'src/contexts/agents/domain/value-objects/routine-schedule.vo.ts#RoutineSchedule.once',
    'src/contexts/agents/domain/value-objects/routine-trigger.vo.ts#RoutineTrigger.schedule',
  ],
  histories: HISTORIES,
  label: ({ cron, zone }) => `"${cron}" in ${zone ?? 'no zone'}`,
  resolve: (history: History) => history,
  model: ({ cron, zone, good, inZone }) => {
    const timezone = zone?.trim() ?? 'UTC';

    return {
      again: good ? { kind: 'schedule', cron, timezone } : 'refused',
      once: inZone
        ? { kind: 'once', at: '2027-01-05T08:00:00.000Z', timezone }
        : 'refused',
      stored: nonEmpty(timezone) ? timezone : 'UTC',
    };
  },
  driver: noting(({ cron, zone }, observe) => {
    const calendar = new CronRoutineCalendar();
    const stored = {
      kind: 'schedule',
      cron,
      timezone: zone?.trim() ?? 'UTC',
    } as const;

    observe('stored', [
      RoutineSchedule.rehydrate(stored).timezone,
      RoutineSchedule.declared(RoutineTrigger.rehydrate(stored)).timezone,
    ]);

    observe(
      'in the app',
      written(() => RoutineSchedule.repeating(` ${cron} `, zone, calendar)),
    );
    observe(
      'once',
      written(() =>
        RoutineSchedule.once(
          new Date('2027-01-05T08:00:00Z'),
          zone,
          calendar,
          new Date('2027-01-04T08:00:00Z'),
        ),
      ),
    );
    observe(
      'in Terraform',
      written(() =>
        RoutineTrigger.schedule(
          { cron: ` ${cron} `, timezone: zone ?? undefined },
          calendar,
        ),
      ),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'in the app',
      'the app takes what can be',
      seen(observations, 'in the app'),
      expected.again,
    ) ??
    differs(
      'in Terraform',
      'Terraform takes what can be',
      seen(observations, 'in Terraform'),
      expected.again,
    ) ??
    differs(
      'once',
      'a follow-up needs a zone that exists',
      seen(observations, 'once'),
      expected.once,
    ) ??
    differs(
      'stored',
      'a stored one without a zone is in UTC',
      seen(observations, 'stored'),
      [expected.stored, expected.stored],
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
      name: 'the app refuses a good one',
      law: 'the app takes what can be',
      history: { enumerated: 0 },
      corrupt: saying('in the app', 'refused'),
    },
    {
      name: 'Terraform refuses a good one',
      law: 'Terraform takes what can be',
      history: { enumerated: 0 },
      corrupt: saying('in Terraform', 'refused'),
    },
    {
      name: 'a good follow-up is refused',
      law: 'a follow-up needs a zone that exists',
      history: { enumerated: 0 },
      corrupt: saying('once', 'refused'),
    },
    {
      name: 'a stored one has no zone',
      law: 'a stored one without a zone is in UTC',
      history: { enumerated: 0 },
      corrupt: saying('stored', ['', '']),
    },
  ],
});
