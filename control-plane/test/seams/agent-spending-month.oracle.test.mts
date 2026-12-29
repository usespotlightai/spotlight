// To which month does a moment belong, and when does that month end? In UTC, wherever the server is.
//
//   2027-12-31T23:59:59.999Z    // → 2027-12, which ends at 2028-01-01T00:00Z
//   2028-01-01T00:30+01:00    // → 2027-12 too
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { HOUR } from './agent-work-in-memory';
import { noting, saying, seen } from './histories';

const YEARS = [2026, 2027, 2028, 2100];

const MONTHS = Array.from({ length: 12 }, (_, at) => at + 1);

const AROUND = [-14 * HOUR, -HOUR, -1, 0, 1, HOUR, 14 * HOUR];

interface History {
  readonly year: number;
  readonly month: number;
  /** Milliseconds from the first moment of the month. */
  readonly offset: number;
}

const HISTORIES: readonly History[] = YEARS.flatMap((year) =>
  MONTHS.flatMap((month) => AROUND.map((offset) => ({ year, month, offset }))),
);

const two = (value: number): string => String(value).padStart(2, '0');

const nameOf = (year: number, month: number): string => `${year}-${two(month)}`;

const startOf = (year: number, month: number): string =>
  `${nameOf(year, month)}-01T00:00:00.000Z`;

const before = ({ year, month }: History) =>
  month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };

const following = (year: number, month: number): string =>
  month === 12 ? startOf(year + 1, 1) : startOf(year, month + 1);

oracleProperty({
  id: 'agent-spending-month',
  law: {
    statement:
      'A moment counts in its calendar month in UTC, and that month ends as the next one begins.',
    authority: "SpendingMonth: 'A calendar month in UTC, as in 2027-01.'",
    limits: 'Moments of up to fourteen hours around the turn of each month.',
  },
  owns: [
    'src/contexts/agents/domain/value-objects/spending-month.vo.ts#SpendingMonth.at',
    'src/contexts/agents/domain/value-objects/spending-month.vo.ts#SpendingMonth.endsAt',
  ],
  histories: HISTORIES,
  label: ({ year, month, offset }) =>
    `${offset} ms after ${startOf(year, month)}`,
  resolve: (history: History) => history,
  model: (history) => {
    const { year, month } = history.offset < 0 ? before(history) : history;

    return { month: nameOf(year, month), endsAt: following(year, month) };
  },
  driver: noting(({ year, month, offset }, observe) => {
    const counted = SpendingMonth.at(
      new Date(Date.parse(startOf(year, month)) + offset),
    );

    observe('month', {
      month: counted.value,
      endsAt: counted.endsAt.toISOString(),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'month',
      'it counts in its month in UTC',
      seen(observations, 'month'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it counts in the next month',
      law: 'it counts in its month in UTC',
      history: { enumerated: 0 },
      corrupt: saying('month', {
        month: '2026-01',
        endsAt: startOf(2026, 2),
      }),
    },
  ],
});
