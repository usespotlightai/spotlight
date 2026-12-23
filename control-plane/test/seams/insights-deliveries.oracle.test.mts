// The pull requests a team delivered, counted the same on the Overview, by day and on Flow.
//
//   one merged today, one closed today  // → 1 merged, 1 closed, merge rate a half
import { dailyOutputFrom } from '@insights/domain/services/daily-output';
import { flowFrom } from '@insights/domain/services/flow';
import { headlineFrom } from '@insights/domain/services/headline';
import type { PullRequestDelivery } from '@insights/domain/services/pull-request-delivery';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';
import { changeOf } from './period-changes';

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 8, 24);
const PERIOD = InsightsPeriod.of('7d', new Date(Date.UTC(2026, 8, 30, 12)));

// Days since the period started: when each was opened, first reviewed and closed. The task opened an hour before, except that nobody knows when for the one still open.
const DELIVERIES = {
  'merged on day 0': {
    task: 1,
    open: -1,
    review: null,
    close: 0,
    merged: true,
  },
  'merged on day 6': { task: 1, open: 1, review: 2, close: 6, merged: true },
  'closed on day 3': { task: 2, open: 2, review: 3, close: 3, merged: false },
  'merged the day before': {
    task: 3,
    open: -3,
    review: -2,
    close: -1,
    merged: true,
  },
  'still open': { task: 4, open: 5, review: null, close: null, merged: false },
} as const;

type Name = keyof typeof DELIVERIES;

const NAMES = [
  'merged on day 0',
  'merged on day 6',
  'closed on day 3',
  'merged the day before',
  'still open',
] as const satisfies readonly Name[];

const at = (day: number, hour = 0): Date =>
  new Date(START + (day * 24 + hour) * HOUR);

const deliveryOf = (name: Name): PullRequestDelivery => {
  const { task, open, review, close, merged } = DELIVERIES[name];

  return {
    taskId: `task ${task}`,
    pullRequest: name,
    openedAt: at(open),
    firstReviewAt: review === null ? null : at(review),
    closedAt: close === null ? null : at(close),
    merged,
    taskOpenedAt: name === 'still open' ? null : at(open, -1),
  };
};

const middleOf = (days: readonly number[]): number | null => {
  const sorted = [...days].sort((one, other) => one - other);
  const middles = sorted.filter(
    (_, index) => Math.abs(index - (sorted.length - 1) / 2) < 1,
  );

  return middles.length === 0
    ? null
    : middles.reduce((sum, each) => sum + each, 0) / middles.length;
};

const spreadOf = (hours: readonly number[]) => ({
  p50: middleOf(hours),
  // Of under ten, the ninetieth percentile by nearest rank is the largest.
  p90: hours.length === 0 ? null : Math.max(...hours),
  count: hours.length,
});

const inHours = ({
  p50,
  p90,
  count,
}: {
  readonly p50: number | null;
  readonly p90: number | null;
  readonly count: number;
}) => ({
  p50: p50 === null ? null : p50 / HOUR,
  p90: p90 === null ? null : p90 / HOUR,
  count,
});

const DATES = [
  '2026-09-24',
  '2026-09-25',
  '2026-09-26',
  '2026-09-27',
  '2026-09-28',
  '2026-09-29',
  '2026-09-30',
] as const;

const NOTHING_SPENT = {
  runs: 0,
  spend: null,
  unpriced: 0,
  mixedCurrencies: false,
};
const SPENT_ON_DAY_4 = {
  runs: 9,
  spend: { amount: 12, currency: 'USD' },
  unpriced: 1,
  mixedCurrencies: false,
};
// The station first ran another config on day 2.
const CONFIG_CHANGE = {
  lineId: 'line_1',
  stationId: 'station_1',
  fingerprint: 'new',
  previousFingerprint: 'old',
  firstRunAt: at(2, 5),
  runId: 'run_1',
};
const COUNTED = {
  runs: 9,
  tasks: 4,
  spend: { amount: 12, currency: 'USD' },
  unpriced: 1,
  mixedCurrencies: false,
  actions: 6,
  people: ['user_ada', 'user_ben'],
};

oracleProperty({
  id: 'insights-deliveries',
  law: {
    statement:
      'Each pull request counts on its own, in the period it was opened, first reviewed or closed in. The days add up to the merged count, the merge rate is of those closed either way, spend is shared among the merged, and merging is timed from the first review, or from the opening without one. Each day carries what was spent and which configs changed on it.',
    authority:
      "insights-pull-request-counts.e2e-spec.ts: 'counts each pull request on its own on Overview, Flow and Pull requests' and 'counts a pull request merged in the period before only in the change'. pull-request-delivery.spec.ts: 'counts the merged pull request of a task whose other pull request closed unmerged'. insights-flow.response.dto.ts: 'From a task opening to its pull request opening, for pull requests opened in the period', 'From a pull request opening to its first review by a person, for first reviews in the period', and 'From a pull request’s first review, or its opening where nobody reviewed it, to its merge'. team-insights.e2e-spec.ts: 'lays the run and its merge out by day, against an empty period before'.",
    limits: 'One period, and not how station runs and asks are counted.',
  },
  owns: [
    'src/contexts/insights/domain/services/headline.ts#headlineFrom',
    'src/contexts/insights/domain/services/flow.ts#flowFrom',
    'src/contexts/insights/domain/services/flow.ts#flowWithin',
    'src/contexts/insights/domain/services/daily-output.ts#dailyOutputFrom',
    'src/contexts/insights/domain/services/pull-request-delivery.ts#mergedWithin',
    'src/contexts/insights/domain/services/pull-request-delivery.ts#finishedWithin',
  ],
  histories: orders(NAMES),
  label: (names) => names.join(', ') || 'none',
  resolve: (names) => names,
  model: (names) => {
    const all = names.map((each) => DELIVERIES[each]);
    const inPeriod = (day: number | null): boolean => day !== null && day >= 0;
    const isBefore = (day: number | null): boolean => day !== null && day < 0;
    const tasksOf = (those: typeof all) => [
      ...new Set(those.map((each) => `task ${each.task}`)),
    ];
    const opened = all.filter((each) => inPeriod(each.open));
    const reviewed = all.filter((each) => inPeriod(each.review));
    const closed = all.filter((each) => inPeriod(each.close));
    const merged = closed.filter((each) => each.merged);

    return {
      merged: merged.length,
      closed: closed.length - merged.length,
      rate: closed.length === 0 ? null : merged.length / closed.length,
      costPerMerge:
        merged.length === 0
          ? null
          : { amount: 12 / merged.length, currency: 'USD' },
      taskToMerge: spreadOf(
        merged.map((each) => (each.close - each.open) * 24 + 1),
      ),
      tasks: tasksOf(merged),
      counted: { ...COUNTED, actionsPerTask: 1.5, activePeople: 2 },
      byDay: DATES.map((date, day) => {
        const mergedThen = merged.filter((each) => each.close === day);

        return {
          day: date,
          ...(day === 4 ? SPENT_ON_DAY_4 : NOTHING_SPENT),
          merged: mergedThen.length,
          mergedTaskIds: tasksOf(mergedThen),
          changes: day === 2 ? ['run_1'] : [],
        };
      }),
      flow: {
        opened: opened.length,
        reviewed: reviewed.length,
        merged: merged.length,
        openedTaskIds: tasksOf(opened),
        reviewedTaskIds: tasksOf(reviewed),
        mergedTaskIds: tasksOf(merged),
        toPullRequest: spreadOf(
          opened.filter((each) => each.close !== null).map(() => 1),
        ),
        toFirstReview: spreadOf(
          reviewed.map((each) => ((each.review ?? 0) - each.open) * 24),
        ),
        toMerge: spreadOf(
          merged.map((each) => (each.close - (each.review ?? each.open)) * 24),
        ),
        changes: {
          opened: changeOf(
            opened.length,
            all.filter((each) => isBefore(each.open)).length,
            'up',
          ),
          reviewed: changeOf(
            reviewed.length,
            all.filter((each) => isBefore(each.review)).length,
            'up',
          ),
          merged: changeOf(
            merged.length,
            all.filter((each) => isBefore(each.close)).length,
            'up',
          ),
        },
      },
    };
  },
  driver: noting((names, observe) => {
    const deliveries = names.map(deliveryOf);
    const headline = headlineFrom(COUNTED, deliveries, PERIOD.current);
    const nothing = { stations: [], inbox: [] };
    const { delivery } = flowFrom(
      { current: nothing, previous: nothing, deliveries },
      PERIOD,
    );

    observe('delivered', {
      merged: headline.mergedPullRequests,
      closed: headline.closedPullRequests,
      rate: headline.mergeRate,
      costPerMerge: headline.costPerMerge,
      taskToMerge: inHours(headline.taskToMerge),
      tasks: headline.mergedTaskIds,
      counted: {
        runs: headline.runs,
        tasks: headline.tasks,
        spend: headline.spend,
        unpriced: headline.unpriced,
        mixedCurrencies: headline.mixedCurrencies,
        actions: headline.actions,
        people: headline.peopleIds,
        actionsPerTask: headline.actionsPerTask,
        activePeople: headline.activePeople,
      },
      byDay: dailyOutputFrom(
        new Map([[DATES[4], SPENT_ON_DAY_4]]),
        deliveries,
        PERIOD,
        [CONFIG_CHANGE],
      ).map((each) => ({
        ...each,
        changes: each.changes.map((change) => change.runId),
      })),
      flow: {
        ...delivery,
        toPullRequest: inHours(delivery.toPullRequest),
        toFirstReview: inHours(delivery.toFirstReview),
        toMerge: inHours(delivery.toMerge),
      },
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'delivered',
      'each pull request once',
      seen(observations, 'delivered'),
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
      law: 'each pull request once',
      history: { enumerated: 1 },
      corrupt: saying('delivered', 'nothing'),
    },
  ],
});
