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

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 8, 24);
const PERIOD = InsightsPeriod.of('7d', new Date(Date.UTC(2026, 8, 30, 12)));

// Days since the period started: when each was opened, first reviewed and closed. The task opened an hour before.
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
    taskOpenedAt: at(open, -1),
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

oracleProperty({
  id: 'insights-deliveries',
  law: {
    statement:
      'Each pull request counts on its own, in the period it was opened, first reviewed or closed in. The days add up to the merged count, the merge rate is of those closed either way, spend is shared among the merged, and merging is timed from the first review, or from the opening without one.',
    authority:
      "insights-pull-request-counts.e2e-spec.ts: 'counts each pull request on its own on Overview, Flow and Pull requests' and 'counts a pull request merged in the period before only in the change'. pull-request-delivery.spec.ts: 'counts the merged pull request of a task whose other pull request closed unmerged'.",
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
    const closed = all.filter((each) => inPeriod(each.close));
    const merged = closed.filter((each) => each.merged);
    const times = (values: readonly (number | null)[]) =>
      middleOf(values.flatMap((each) => (each === null ? [] : [each])));

    return {
      merged: merged.length,
      closed: closed.length - merged.length,
      rate: closed.length === 0 ? null : merged.length / closed.length,
      costPerMerge: merged.length === 0 ? null : 12 / merged.length,
      byDay: [0, 1, 2, 3, 4, 5, 6].map(
        (day) => merged.filter((each) => each.close === day).length,
      ),
      flow: {
        opened: all.filter((each) => inPeriod(each.open)).length,
        reviewed: all.filter((each) => inPeriod(each.review)).length,
        merged: merged.length,
        toReviewDays: times(
          all
            .filter((each) => inPeriod(each.review))
            .map((each) => each.review && each.review - each.open),
        ),
        toMergeDays: times(
          merged.map((each) => each.close - (each.review ?? each.open)),
        ),
        // One merged the period before, or none: nothing can be said of a change from none.
        mergedBefore: names.includes('merged the day before')
          ? merged.length - 1
          : merged.length === 0
            ? 0
            : null,
      },
      tasks: new Set(merged.map((each) => each.task)).size,
    };
  },
  driver: noting((names, observe) => {
    const deliveries = names.map(deliveryOf);
    const headline = headlineFrom(
      {
        runs: 0,
        tasks: 0,
        spend: { amount: 12, currency: 'USD' },
        unpriced: 0,
        mixedCurrencies: false,
        actions: 0,
        people: [],
      },
      deliveries,
      PERIOD.current,
    );
    const nothing = { stations: [], inbox: [] };
    const { delivery } = flowFrom(
      { current: nothing, previous: nothing, deliveries },
      PERIOD,
    );
    const days = (ms: number | null) => (ms === null ? null : ms / 24 / HOUR);

    observe('delivered', {
      merged: headline.mergedPullRequests,
      closed: headline.closedPullRequests,
      rate: headline.mergeRate,
      costPerMerge: headline.costPerMerge?.amount ?? null,
      byDay: dailyOutputFrom(new Map(), deliveries, PERIOD, []).map(
        (each) => each.merged,
      ),
      flow: {
        opened: delivery.opened,
        reviewed: delivery.reviewed,
        merged: delivery.merged,
        toReviewDays: days(delivery.toFirstReview.p50),
        toMergeDays: days(delivery.toMerge.p50),
        mergedBefore: delivery.changes.merged?.by ?? null,
      },
      tasks: headline.mergedTaskIds.length,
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
