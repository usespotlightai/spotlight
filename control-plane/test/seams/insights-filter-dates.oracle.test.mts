// Which weeks and days the drill-downs of Insights take.
//
//   week=2026-09-28  // → that week
//   week=2026-02-30  // → turned away: there is no such day
import {
  pullRequestFilterOf,
  type PullRequestFilterInput,
} from '@insights/domain/services/pull-request-filter';
import {
  runFilterOf,
  type RunFilterInput,
} from '@insights/domain/services/run-filter';
import {
  InsightsPeriod,
  type Window,
} from '@insights/domain/value-objects/insights-period.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const pad = (value: number): string => String(value).padStart(2, '0');

// Every day a month could have, real or not, and what is no date at all.
const QUERIES: readonly string[] = [
  ...Array.from({ length: 14 }, (_, month) =>
    Array.from({ length: 33 }, (__, day) => `2026-${pad(month)}-${pad(day)}`),
  ).flat(),
  '',
  'today',
  '2026-9-28',
  '2026-09-28T00:00:00Z',
];

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const MONDAY = 1;

const realDayOf = (query: string): Date | null => {
  const written = /^2026-(\d\d)-(\d\d)$/.exec(query);

  if (!written) {
    return null;
  }

  const month = Number(written[1]);
  const day = Number(written[2]);

  return day >= 1 && day <= (itemAt(DAYS, month - 1) ?? 0)
    ? new Date(Date.UTC(2026, month - 1, day))
    : null;
};

const PERIOD = InsightsPeriod.of('30d', new Date(Date.UTC(2026, 8, 30, 12)));

const NO_PULL_REQUEST_FILTER: PullRequestFilterInput = {
  repositories: null,
  author: null,
  type: null,
  state: null,
  week: null,
  reverted: false,
  rounds: null,
  compared: false,
};

const NO_RUN_FILTER: RunFilterInput = {
  lineId: null,
  stationId: null,
  outcome: null,
  harness: null,
  model: { kind: 'any' },
  repository: { kind: 'any' },
  fingerprint: null,
  taskId: null,
  taskIds: null,
  personId: null,
  day: null,
  week: null,
  skillEnabled: null,
  skillUsed: null,
  server: null,
  serverFailed: null,
  failedAfter: null,
  dismissedTool: null,
  dismissedServer: { kind: 'any' },
  pullRequestState: null,
  humanAction: null,
  resolution: null,
  asked: false,
};

const DAY_MS = 24 * 60 * 60 * 1000;

const startOr = (read: () => Window | null): unknown => {
  try {
    const window = read();

    return window === null
      ? null
      : {
          from: window.from.toISOString().slice(0, 10),
          days: (window.to.getTime() - window.from.getTime()) / DAY_MS,
        };
  } catch (error) {
    return error instanceof Error ? error.constructor.name : 'thrown';
  }
};

oracleProperty({
  id: 'insights-filter-dates',
  law: {
    statement:
      'A drill-down takes only days that exist. Pull requests are narrowed to the week starting that day, runs only to one starting on a Monday, and runs to a day only within the period.',
    authority:
      "team-insights.controller.ts, which the API documents: pull requests 'that closed in the week starting this UTC day, as YYYY-MM-DD'. pull-request-filter.ts: 'week must be a date in the form YYYY-MM-DD'. run-filter-query.spec.ts: 'rejects a week that is not a real day, or starts on a day other than Monday' and 'narrows to a day of the period, and rejects a day it cannot read or that falls outside the period'.",
    limits: 'One year, not a leap year, and one period.',
  },
  owns: [
    'src/contexts/insights/domain/services/pull-request-filter.ts#weekOf',
    'src/contexts/insights/domain/services/run-filter.ts#weekOf',
    'src/contexts/insights/domain/services/run-filter.ts#dayOf',
    'src/contexts/insights/domain/value-objects/insights-period.vo.ts#dayStartOf',
  ],
  histories: [null, ...QUERIES],
  label: (query) => (query === null ? 'not asked' : query || 'an empty value'),
  resolve: (query) => query,
  model: (query) => {
    if (query === null) {
      return { pullRequests: null, runWeek: null, runDay: null };
    }

    const day = realDayOf(query);
    const taking = (days: number) => ({ from: query, days });

    return {
      pullRequests: day ? taking(7) : 'InvalidPullRequestFilterError',
      runWeek:
        day?.getUTCDay() === MONDAY ? taking(7) : 'InvalidRunFilterError',
      runDay:
        day && query >= '2026-09-01' && query <= '2026-09-30'
          ? taking(1)
          : 'InvalidRunFilterError',
    };
  },
  driver: noting((query, observe) => {
    observe('starts', {
      pullRequests: startOr(
        () =>
          pullRequestFilterOf({ ...NO_PULL_REQUEST_FILTER, week: query }).week,
      ),
      runWeek: startOr(
        () =>
          runFilterOf({ ...NO_RUN_FILTER, week: query }, PERIOD.current).week,
      ),
      runDay: startOr(
        () => runFilterOf({ ...NO_RUN_FILTER, day: query }, PERIOD.current).day,
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'starts',
      'only days that exist',
      seen(observations, 'starts'),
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
      law: 'only days that exist',
      history: { enumerated: 1 },
      corrupt: saying('starts', 'nothing'),
    },
  ],
});
