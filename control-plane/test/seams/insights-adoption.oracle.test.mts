// Who uses Spotlight, and who is new to it in a period.
//
//   ada, first seen last year, active this week  // → active, not new
import { adoptionFrom } from '@insights/domain/services/adoption';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';
import { changeOf } from './period-changes';

const day = (date: number): Date => new Date(Date.UTC(2026, 8, date, 12));
const PERIOD = InsightsPeriod.of('7d', day(30));

// The first day each is seen in what was counted, and the earlier day kept of them, if any.
const PEOPLE = {
  ada: { counted: 25, kept: 2, isNew: false, opened: 1, actions: 5, chats: 0 },
  ben: {
    counted: 26,
    kept: null,
    isNew: true,
    opened: 2,
    actions: 6,
    chats: 3,
  },
  cleo: { counted: 27, kept: 29, isNew: true, opened: 3, actions: 7, chats: 1 },
  dan: {
    counted: 23,
    kept: null,
    isNew: false,
    opened: 4,
    actions: 8,
    chats: 2,
  },
} as const;

const NAMES = [
  'ada',
  'ben',
  'cleo',
  'dan',
] as const satisfies readonly (keyof typeof PEOPLE)[];

const BEFORE = [0, 2] as const;
const MONTHLY = [0, 4] as const;

oracleProperty({
  id: 'insights-adoption',
  law: {
    statement:
      'A person is new in the period they were first seen in, by the earliest day known of them. Those active are compared with the period before, and stickiness is how many of a month’s people used it in its last week.',
    authority:
      "insights-people.response.dto.ts: 'People whose first activity on the team was this period', 'Active people against the period before', and 'Weekly over monthly active people'.",
    limits: 'Not how people are counted from what they did.',
  },
  owns: ['src/contexts/insights/domain/services/adoption.ts#adoptionFrom'],
  histories: orders(NAMES).flatMap((names) =>
    BEFORE.flatMap((before) =>
      MONTHLY.map((monthly) => ({ names, before, monthly })),
    ),
  ),
  label: ({ names, before, monthly }) =>
    `${names.join(', ') || 'nobody'}; ${before} before; ${monthly} a month`,
  resolve: (history) => history,
  model: ({ names, before, monthly }) => ({
    active: names.length,
    change: changeOf(names.length, before, 'up'),
    weekly: 3,
    monthly,
    adopters: names.filter((each) => PEOPLE[each].isNew).length,
    stickiness: monthly === 0 ? null : 3 / monthly,
    people: names.map((each) => {
      const { counted, kept, ...person } = PEOPLE[each];

      return {
        name: each,
        ...person,
        firstSeen: Math.min(counted, kept ?? counted),
        lastActive: 30,
      };
    }),
  }),
  driver: noting(({ names, before, monthly }, observe) => {
    const adoption = adoptionFrom(
      {
        people: names.map((each) => ({
          personId: each,
          opened: PEOPLE[each].opened,
          actions: PEOPLE[each].actions,
          chats: PEOPLE[each].chats,
          firstAt: day(PEOPLE[each].counted),
          lastActiveAt: day(30),
        })),
        before,
        weekly: 3,
        monthly,
      },
      PERIOD,
      new Map(
        names.flatMap((each) => {
          const { kept } = PEOPLE[each];

          return kept === null ? [] : [[each, day(kept)] as const];
        }),
      ),
    );

    observe('adoption', {
      active: adoption.activeCount,
      change: adoption.activeChange,
      weekly: adoption.weeklyCount,
      monthly: adoption.monthlyCount,
      adopters: adoption.newAdopterCount,
      stickiness: adoption.stickiness,
      people: adoption.people.map((each) => ({
        name: each.personId,
        isNew: each.isNew,
        opened: each.tasksOpened,
        actions: each.actions,
        chats: each.chats,
        firstSeen: each.firstSeenAt.getUTCDate(),
        lastActive: each.lastActiveAt.getUTCDate(),
      })),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'adoption',
      'by the earliest day known',
      seen(observations, 'adoption'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'by the earliest day known',
      history: { enumerated: 1 },
      corrupt: saying('adoption', 'nothing'),
    },
  ],
});
