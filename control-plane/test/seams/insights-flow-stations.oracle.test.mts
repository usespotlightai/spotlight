// What each station did in a period, set against the one before it.
//
//   ran for 2 tasks, 1 the period before, asked twice  // → 2 tasks, up by one whole, 2 asks
import {
  type FlowWindowCounts,
  flowFrom,
} from '@insights/domain/services/flow';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { changeOf } from './period-changes';

const PERIOD = InsightsPeriod.of('7d', new Date(Date.UTC(2026, 8, 30, 12)));
const TASKS = [0, 1, 2] as const;
// None is a station that ran nothing the period before.
const BEFORE = [null, 0, 1, 2] as const;
const QUEUED = { p50: 1, p90: 2, count: 3 };
const RUNNING = { p50: 4, p90: 5, count: 3 };
const WAITED = { p50: 6, p90: 7, count: 1 };

const stationOf = (stationId: string, tasks: number) => ({
  lineId: 'line_1',
  stationId,
  taskIds: Array.from({ length: tasks }, (_, index) => `task ${index}`),
  runs: tasks + 1,
  queued: QUEUED,
  running: RUNNING,
});

const askedAt = (stationId: string): FlowWindowCounts['inbox'][number] => ({
  stationId,
  asks: 2,
  unanswered: 1,
  inbox: WAITED,
});

oracleProperty({
  id: 'insights-flow-stations',
  law: {
    statement:
      'Each station that ran in the period is listed with its tasks, runs, waits and asks, and its tasks are set against those it had the period before, none where it ran none. That change is neither good nor bad.',
    authority:
      "insights-flow.response.dto.ts: 'Tasks it ran for', 'Tasks it ran for the period before; 0 where it ran none', 'Its tasks against the period before', 'Times it asked a person', and 'Asks nobody has answered yet'. team-insights.e2e-spec.ts: 'shows where the task waited, on to its merge'.",
    limits: 'The counts are given, not how they are counted from the runs.',
  },
  owns: [
    'src/contexts/insights/domain/services/flow.ts#flowFrom',
    'src/contexts/insights/domain/services/flow.ts#flowWithin',
  ],
  histories: TASKS.flatMap((tasks) =>
    BEFORE.flatMap((before) =>
      [true, false].map((asked) => ({ tasks, before, asked })),
    ),
  ),
  label: ({ tasks, before, asked }) =>
    `${tasks} tasks, ${before ?? 'no run'} before${asked ? ', asked' : ''}`,
  resolve: (history) => history,
  model: ({ tasks, before, asked }) => {
    const other = stationOf('station_2', 1);

    return [
      {
        ...stationOf('station_1', tasks),
        tasks,
        inbox: asked ? WAITED : { p50: null, p90: null, count: 0 },
        asks: asked ? 2 : 0,
        unanswered: asked ? 1 : 0,
        tasksBefore: before ?? 0,
        tasksChange: changeOf(tasks, before ?? 0, 'neither'),
      },
      {
        ...other,
        tasks: 1,
        inbox: { p50: null, p90: null, count: 0 },
        asks: 0,
        unanswered: 0,
        tasksBefore: 0,
        tasksChange: changeOf(1, 0, 'neither'),
      },
    ];
  },
  driver: noting(({ tasks, before, asked }, observe) => {
    const flow = flowFrom(
      {
        current: {
          stations: [stationOf('station_1', tasks), stationOf('station_2', 1)],
          inbox: asked ? [askedAt('station_1')] : [],
        },
        previous: {
          stations: before === null ? [] : [stationOf('station_1', before)],
          // What it asked the period before says nothing of this one.
          inbox: [askedAt('station_1'), askedAt('station_2')],
        },
        deliveries: [],
      },
      PERIOD,
    );

    observe('stations', flow.stations);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'stations',
      'each with its tasks, waits and asks',
      seen(observations, 'stations'),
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
      law: 'each with its tasks, waits and asks',
      history: { enumerated: 1 },
      corrupt: saying('stations', 'nothing'),
    },
  ],
});
