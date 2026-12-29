// Which days a period covers.
//
//   7d, read on 30 September  // → 24 to 30 September, against 17 to 23
import { InvalidInsightsPeriodError } from '@insights/domain/exceptions/invalid-insights-period.error';
import {
  INSIGHTS_PERIODS,
  InsightsPeriod,
  within,
} from '@insights/domain/value-objects/insights-period.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const refusing = (read: () => unknown): string => {
  try {
    read();

    return 'taken';
  } catch (error) {
    return error instanceof InvalidInsightsPeriodError ? 'refused' : 'broken';
  }
};

const HOUR = 60 * 60 * 1000;
const LENGTHS = { '7d': 7, '30d': 30, '90d': 90 } as const;

// Around the start of a year, a leap day and a change of the clocks, at the edges of a day.
const NOWS = [
  '2026-01-01T00:00:00.000Z',
  '2026-03-29T12:00:00.000Z',
  '2026-09-30T23:59:59.999Z',
  '2028-03-01T00:00:00.000Z',
] as const;

oracleProperty({
  id: 'insights-periods',
  law: {
    statement:
      'A period is its number of whole UTC days up to and with today, and the period before is as many days up to it. Each moment is in at most one of the two, and in exactly one of the days listed when it is in this one. No other name is a period.',
    authority:
      "replay-insights.e2e-spec.ts: 'looks back over the same UTC days as the team’s insights'. insights-pull-request-counts.e2e-spec.ts: 'counts a pull request merged in the period before only in the change'. team-insights.e2e-spec.ts: 'lays the run and its merge out by day, against an empty period before'.",
    limits: 'Not the last week and month that adoption reads.',
  },
  owns: [
    'src/contexts/insights/domain/value-objects/insights-period.vo.ts#InsightsPeriod.of',
    'src/contexts/insights/domain/value-objects/insights-period.vo.ts#InsightsPeriod.days',
    'src/contexts/insights/domain/value-objects/insights-period.vo.ts#within',
  ],
  histories: INSIGHTS_PERIODS.flatMap((name) =>
    NOWS.flatMap((now) =>
      [0, 1, 6, 7, 8, 13, 14, 29, 30, 59, 60, 89, 90, 179, 180].flatMap((ago) =>
        ['first', 'last'].map((edge) => ({ name, now, ago, edge })),
      ),
    ),
  ),
  label: ({ name, now, ago, edge }) =>
    `${name} at ${now}: the ${edge} moment ${ago} days ago`,
  resolve: (history) => history,
  model: ({ name, now, ago }) => {
    const length = LENGTHS[name];

    return {
      named: 'refused',
      from:
        Date.parse(`${now.slice(0, 10)}T00:00:00.000Z`) -
        (length - 1) * 24 * HOUR,
      days: length,
      now: ago < length,
      before: ago >= length && ago < length * 2,
      listed: ago < length ? length - 1 - ago : -1,
    };
  },
  driver: noting(({ name, now, ago, edge }, observe) => {
    const period = InsightsPeriod.of(name, new Date(now));
    const today = Date.parse(`${now.slice(0, 10)}T00:00:00.000Z`);
    const moment = new Date(
      today - ago * 24 * HOUR + (edge === 'last' ? 24 * HOUR - 1 : 0),
    );

    observe('period', {
      named: refusing(() => InsightsPeriod.of(`${name}s`, new Date(now))),
      from: period.current.from.getTime(),
      days: period.days.length,
      now: within(period.current, moment),
      before: within(period.previous, moment),
      listed: period.days.indexOf(moment.toISOString().slice(0, 10)),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'period',
      'whole days up to today',
      seen(observations, 'period'),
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
      law: 'whole days up to today',
      history: { enumerated: 1 },
      corrupt: saying('period', 'nothing'),
    },
  ],
});
