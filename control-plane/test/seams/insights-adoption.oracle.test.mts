// Who uses Spotlight, and who is new to it in a period.
//
//   ada, first seen last year, active this week  // → active, not new
import { adoptionFrom } from '@insights/domain/services/adoption';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const day = (date: number): Date => new Date(Date.UTC(2026, 8, date, 12));
const PERIOD = InsightsPeriod.of('7d', day(30));

// The first day each is seen in what was counted, and the earlier day kept of them, if any.
const PEOPLE = {
  ada: { counted: 25, kept: 2, isNew: false },
  ben: { counted: 26, kept: null, isNew: true },
  cleo: { counted: 27, kept: 29, isNew: true },
  dan: { counted: 23, kept: null, isNew: false },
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
    change:
      names.length === before
        ? 0
        : before === 0
          ? null
          : (names.length - before) / before,
    adopters: names.filter((each) => PEOPLE[each].isNew).length,
    stickiness: monthly === 0 ? null : 3 / monthly,
    firstSeen: names.map((each) => {
      const { counted, kept } = PEOPLE[each];

      return Math.min(counted, kept ?? counted);
    }),
  }),
  driver: noting(({ names, before, monthly }, observe) => {
    const adoption = adoptionFrom(
      {
        people: names.map((each) => ({
          personId: each,
          opened: 1,
          actions: 0,
          chats: 0,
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
      change: adoption.activeChange?.by ?? null,
      adopters: adoption.newAdopterCount,
      stickiness: adoption.stickiness,
      firstSeen: adoption.people.map((each) => each.firstSeenAt.getUTCDate()),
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
