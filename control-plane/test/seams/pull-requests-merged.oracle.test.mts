// The merged pull requests of a period are one number wherever Insights shows it.
//
//   task 1: one merged, one closed   // → merged 1, closed 1, on every view
import { dailyOutputFrom } from '@insights/domain/services/daily-output';
import { flowFrom } from '@insights/domain/services/flow';
import { headlineFrom } from '@insights/domain/services/headline';
import type { PullRequestDelivery } from '@insights/domain/services/pull-request-delivery';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import {
  differs,
  type GeneratedHistories,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';
import fc from 'fast-check';

import { noting, saying, seen } from './histories';

const HOUR_MS = 3_600_000;
const PERIOD = InsightsPeriod.of('7d', new Date('2026-11-20T12:00:00.000Z'));
const NO_WORK = { stations: [], inbox: [] };
const SPAN_HOURS = 24 * 21;

const hourOf = (at: Date): number =>
  (at.getTime() - PERIOD.previous.from.getTime()) / HOUR_MS;
const atHour = (hour: number): Date =>
  new Date(PERIOD.previous.from.getTime() + hour * HOUR_MS);

const FROM = hourOf(PERIOD.current.from);
const TO = hourOf(PERIOD.current.to);

const STATES = [
  'a task merges one and closes another',
  'one closes as the period starts',
  'one closes as the period ends',
  'one never closes',
] as const;

interface Delivery {
  readonly task: number;
  readonly opened: number;
  readonly reviewed: number | null;
  readonly closed: number | null;
  readonly merged: boolean;
}

const counted = ({ closed }: Delivery): boolean =>
  closed !== null && closed >= FROM && closed < TO;

const reached = (
  all: readonly Delivery[],
): readonly (typeof STATES)[number][] => {
  const entered: Record<(typeof STATES)[number], boolean> = {
    'a task merges one and closes another': all
      .filter(counted)
      .some((one, _, these) =>
        these.some(
          (other) => one.merged && !other.merged && one.task === other.task,
        ),
      ),
    'one closes as the period starts': all.some(
      ({ closed }) => closed === FROM,
    ),
    'one closes as the period ends': all.some(({ closed }) => closed === TO),
    'one never closes': all.some(({ closed }) => closed === null),
  };

  return STATES.filter((state) => entered[state]);
};

// Hours: when it opened, and how long after that it was reviewed and closed.
interface Planned {
  readonly task: number;
  readonly opened: number;
  readonly review: number | null;
  readonly close: number | null;
  readonly merged: boolean;
}

const planned = (over: Partial<Planned>): Planned => ({
  task: 1,
  opened: FROM,
  review: null,
  close: 1,
  merged: true,
  ...over,
});

const histories: GeneratedHistories<readonly Planned[]> = {
  arbitrary: fc.array(
    fc.record({
      task: fc.integer({ min: 1, max: 4 }),
      opened: fc.integer({ min: 0, max: SPAN_HOURS }),
      review: fc.option(fc.nat({ max: 48 }), { nil: null }),
      close: fc.option(fc.integer({ min: 1, max: 96 }), { nil: null }),
      merged: fc.boolean(),
    }),
    { maxLength: 12 },
  ),
  states: STATES,
  runs: 100,
  fixedSeeds: [20261222],
  constructed: [
    {
      name: 'a task merges at both ends of the period, and closes another',
      enters: STATES,
      build: () => [
        planned({ opened: FROM - 1 }),
        planned({ opened: TO - 1 }),
        planned({ merged: false }),
        planned({ close: null }),
      ],
    },
  ],
};

oracleProperty({
  id: 'pull-requests-merged',
  law: {
    statement:
      'Each pull request merged in the period counts once, whatever its task did, and the headline, the daily output and the flow say the same number. Those that closed without a merge count as closed.',
    authority:
      "The generated test this replaces: 'count each pull request on its own, the same on the headline, the daily output and the flow'; and pull-request-delivery.spec.ts: 'counts the merged pull request of a task whose other pull request closed unmerged'.",
    limits: 'Not the rates and times those views show beside it.',
  },
  owns: [
    'src/contexts/insights/domain/services/pull-request-delivery.ts#finishedWithin',
    'src/contexts/insights/domain/services/pull-request-delivery.ts#mergedWithin',
    'src/contexts/insights/domain/services/pull-request-delivery.ts#tasksOf',
  ],
  histories,
  resolve: (all) =>
    all.map(({ task, opened, review, close, merged }): Delivery => ({
      task,
      opened,
      reviewed: review === null ? null : opened + review,
      closed: close === null ? null : opened + close,
      merged: close !== null && merged,
    })),
  model: (all) => {
    const mine = all.filter(counted);
    const count = mine.filter((each) => each.merged).length;

    return {
      headline: count,
      flow: count,
      daily: count,
      closed: mine.length - count,
      tasks: [1, 2, 3, 4]
        .filter((task) =>
          mine.some((each) => each.merged && each.task === task),
        )
        .map((task) => `task_${task}`),
    };
  },
  reached,
  driver: noting((all, observe) => {
    const deliveries = all.map(
      (
        { task, opened, reviewed, closed, merged },
        at,
      ): PullRequestDelivery => ({
        taskId: `task_${task}`,
        pullRequest: `https://github.com/acme/api/pull/${at + 1}`,
        openedAt: atHour(opened),
        firstReviewAt: reviewed === null ? null : atHour(reviewed),
        closedAt: closed === null ? null : atHour(closed),
        merged,
        taskOpenedAt: atHour(Math.max(0, opened - 1)),
      }),
    );
    const headline = headlineFrom(
      {
        runs: 0,
        tasks: 0,
        spend: null,
        unpriced: 0,
        mixedCurrencies: false,
        actions: 0,
        people: [],
      },
      deliveries,
      PERIOD.current,
    );

    observe('counts', {
      headline: headline.mergedPullRequests,
      flow: flowFrom(
        { current: NO_WORK, previous: NO_WORK, deliveries },
        PERIOD,
      ).delivery.merged,
      daily: dailyOutputFrom(new Map(), deliveries, PERIOD, []).reduce(
        (sum, day) => sum + day.merged,
        0,
      ),
      closed: headline.closedPullRequests,
      tasks: [...headline.mergedTaskIds].sort(),
    });
  }),
  check: (_all, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('counts', 'one number', seen(observations, 'counts'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: {
        constructed:
          'a task merges at both ends of the period, and closes another',
      },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'nothing merged',
      law: 'one number',
      history: {
        constructed:
          'a task merges at both ends of the period, and closes another',
      },
      corrupt: saying('counts', { headline: 0 }),
    },
  ],
});
