// What fails at each station, summed up from the failures of its tasks and runs.
//
//   loop in task 1 (2 in a row), loop in task 2 (5 in a row)  // → one line: 2 failures, 5 in a row
//   a run that timed out on its last try, one cancelled while it waited to retry  // → timed-out: 2 failed runs
import {
  runFailureSummaries,
  taskFailureSummaries,
} from '@insights/domain/services/failure-summaries';
import { NO_RUNS, runTally } from '@insights/domain/services/run-tally';
import { stationReportsFrom } from '@insights/domain/services/station-reports';
import { FailureOccurrence } from '@insights/domain/value-objects/failure-occurrence.vo';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { endedRecord, factOf } from '@insights/runs.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const AT = new Date(Date.UTC(2026, 8, 30, 12));
const PERIOD = InsightsPeriod.of('7d', AT);

const FAILURES = {
  'loop in task 1': {
    source: 'hook:notify',
    code: 'loop',
    task: 'task_1',
    inARow: 2,
    station: 'station_1',
    line: 'line_1',
  },
  'loop in task 2': {
    source: 'hook:notify',
    code: 'loop',
    task: 'task_2',
    inARow: 5,
    station: 'station_1',
    line: 'line_1',
  },
  'loop of a run': {
    source: 'run',
    code: 'loop',
    task: 'task_1',
    inARow: 1,
    station: 'station_2',
    line: 'line_1',
  },
  'late at no line': {
    source: 'run',
    code: 'late',
    task: 'task_1',
    inARow: 1,
    station: 'station_3',
    line: null,
  },
} as const;

type Name = keyof typeof FAILURES;

// How a run ended, and why it failed if it is a failed run: 'none given' if it never said.
const ENDED = {
  exited: { ending: 'failed', failure: 'exited', failedFor: 'exited' },
  'failed, no reason': {
    ending: 'failed',
    failure: null,
    failedFor: 'none given',
  },
  'timed out': {
    ending: 'failed',
    failure: 'timed-out',
    failedFor: 'timed-out',
  },
  'timed out on its last try': {
    ending: 'exhausted',
    failure: 'timed-out',
    failedFor: 'timed-out',
  },
  'timed out, then cancelled': {
    ending: 'cancelled',
    failure: 'timed-out',
    failedFor: 'timed-out',
  },
  'lost its host on its last try': {
    ending: 'exhausted',
    failure: 'runner-lost',
    failedFor: null,
  },
  cancelled: { ending: 'cancelled', failure: null, failedFor: null },
  stopped: { ending: 'stopped', failure: null, failedFor: null },
  completed: { ending: 'completed', failure: null, failedFor: null },
} as const;

type Ended = keyof typeof ENDED;

const ENDED_NAMES = [
  'exited',
  'failed, no reason',
  'timed out',
  'timed out on its last try',
  'timed out, then cancelled',
  'lost its host on its last try',
  'cancelled',
  'stopped',
  'completed',
] as const satisfies readonly Ended[];

const NAMES = [
  'loop in task 1',
  'loop in task 2',
  'loop of a run',
  'late at no line',
] as const satisfies readonly Name[];

const inOrder = <T,>(items: readonly T[]): readonly T[] =>
  [...items].sort((one, other) =>
    JSON.stringify(one) < JSON.stringify(other) ? -1 : 1,
  );

const summed = (names: readonly Name[]) =>
  [
    ...new Set(
      names.map((each) => `${FAILURES[each].source} ${FAILURES[each].code}`),
    ),
  ].map((kind) => {
    const same = names.filter(
      (each) => `${FAILURES[each].source} ${FAILURES[each].code}` === kind,
    );

    return {
      kind,
      times: same.length,
      inARow: Math.max(...same.map((each) => FAILURES[each].inARow)),
      tasks: inOrder([...new Set(same.map((each) => FAILURES[each].task))]),
    };
  });

oracleProperty({
  id: 'insights-failure-summaries',
  law: {
    statement:
      'Failures of one source and code are one line: how many there were, the most in a row, and each task once, the most frequent first. A station with failures and no runs is still reported when its line is known. Only failed runs count as run failures.',
    authority:
      "team-insights.e2e-spec.ts: 'shows each station’s tally and its task failures apart from its run failures'. station-insights.e2e-spec.ts: 'counts a timed-out run against its station as a run failure, also one cancelled as it waited to try again, and names them'.",
    limits: 'Not which of two equally frequent failures comes first.',
  },
  owns: [
    'src/contexts/insights/domain/services/failure-summaries.ts#taskFailureSummaries',
    'src/contexts/insights/domain/services/failure-summaries.ts#runFailureSummaries',
    'src/contexts/insights/domain/services/failure-summaries.ts#mostRunsFirst',
    'src/contexts/insights/domain/services/station-reports.ts#stationReportsFrom',
  ],
  histories: sequences(NAMES, 4),
  label: (names) => names.join(', ') || 'none',
  resolve: (names) => names,
  model: (names) => ({
    lines: inOrder(summed(names)),
    mostFirst: true,
    stations: ['station_1', 'station_2'].flatMap((station) => {
      const there = names.filter((each) => FAILURES[each].station === station);

      return station === 'station_1' || there.length > 0
        ? [
            {
              station,
              line: 'line_1',
              lines: inOrder(summed(there)),
              // Only the first is known to have run, on the last day.
              runs: station === 'station_1' ? 5 : 0,
              byDay: [0, 0, 0, 0, 0, 0, station === 'station_1' ? 5 : 0],
              failedRuns: station === 'station_1' ? ['late 3', 'loop 1'] : [],
            },
          ]
        : [];
    }),
    // Each failure is a failed run too, next to one that completed.
    runs: inOrder(
      [...new Set(names.map((each) => FAILURES[each].code))].map((code) => ({
        failure: code,
        runs: names.filter((each) => FAILURES[each].code === code).length,
        runIds: names.flatMap((each, index) =>
          FAILURES[each].code === code ? [`run_${index}`] : [],
        ),
      })),
    ),
  }),
  driver: noting((names, observe) => {
    const located = names.map((name) => {
      const { source, code, task, inARow, station, line } = FAILURES[name];

      return {
        taskId: task,
        lineId: line,
        occurrence: FailureOccurrence.of({
          stationId: StationId.of(station),
          runId: null,
          source,
          code,
          occurrences: inARow,
          at: AT,
        }),
      };
    });
    const read = (summaries: ReturnType<typeof taskFailureSummaries>) =>
      inOrder(
        summaries.map((each) => ({
          kind: `${each.source} ${each.code}`,
          times: each.occurrences,
          inARow: each.maxInARow,
          tasks: inOrder(each.taskIds),
        })),
      );
    const descends = (counts: readonly number[]) =>
      counts.every(
        (each, index) => index === 0 || each <= (counts[index - 1] ?? 0),
      );
    const lines = taskFailureSummaries(located);
    const failedRuns = runFailureSummaries([
      factOf(endedRecord('completed')),
      ...names.map((name, index) =>
        factOf(
          endedRecord(`run_${index}`, {
            ending: 'failed',
            failure: FAILURES[name].code,
          }),
        ),
      ),
    ]);
    const nothing = { current: NO_RUNS, previous: NO_RUNS, byDay: new Map() };
    const ran = { ...NO_RUNS, runs: 5 };
    const stations = stationReportsFrom(
      {
        team: nothing,
        stations: [
          {
            lineId: 'line_1',
            stationId: 'station_1',
            current: ran,
            previous: NO_RUNS,
            byDay: new Map([['2026-09-30', ran]]),
            runFailures: [
              { failure: 'loop', runs: 1, runIds: ['run_1'] },
              { failure: 'late', runs: 3, runIds: ['run_2'] },
            ],
          },
        ],
        failing: located,
      },
      PERIOD,
    );

    observe('failures', {
      lines: read(lines),
      mostFirst:
        descends(lines.map((each) => each.occurrences)) &&
        descends(failedRuns.map((each) => each.runs)),
      stations: stations.map((each) => ({
        station: each.stationId,
        line: each.lineId,
        lines: read(each.taskFailures),
        runs: each.tally.runs,
        byDay: each.trend.map(({ tally }) => tally.runs),
        failedRuns: each.runFailures.map(
          ({ failure, runs }) => `${failure} ${runs}`,
        ),
      })),
      runs: inOrder(
        failedRuns.map(({ failure, runs, runIds }) => ({
          failure,
          runs,
          runIds,
        })),
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'failures',
      'one line for each kind',
      seen(observations, 'failures'),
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
      law: 'one line for each kind',
      history: { enumerated: 1 },
      corrupt: saying('failures', 'nothing'),
    },
  ],
});

oracleProperty({
  id: 'insights-run-failure-reasons',
  law: {
    statement:
      'Each failed run is in the line of its reason, and in no other: it failed, or it timed out, whether that ended it, was its last try, or it was cancelled while it waited to retry. The reason of each that timed out is timed-out. No other run is in any line, and the lines add up to the failed runs that the tally counts.',
    authority:
      "station-insights.e2e-spec.ts: 'counts a timed-out run against its station as a run failure, also one cancelled as it waited to try again, and names them'. run-tally.spec.ts: 'counts a run that timed out as failed, whether it failed or ran out of tries, and names it timed out'. run-fact.vo.spec.ts: 'counts a run cancelled while it waited to retry its own time-out as a timed-out run of its station'. failure-summaries.spec.ts: 'leaves out a run that ran out of tries for another reason, and a cancelled one'.",
    limits:
      'At most three runs, none of them superseded. Not the order of the lines. Not the lists of the Insights pages, which the database sums up.',
  },
  owns: [
    'src/contexts/insights/domain/services/failure-summaries.ts#runFailureSummaries',
  ],
  histories: sequences(ENDED_NAMES, 3),
  label: (names) => names.join('; ') || 'no runs',
  resolve: (names) => names,
  model: (names) => {
    const failed = names.flatMap((each, index) => {
      const { failedFor } = ENDED[each];

      return failedFor === null ? [] : [{ failedFor, run: `run_${index}` }];
    });

    return {
      lines: inOrder(
        [...new Set(failed.map((each) => each.failedFor))].map((reason) => {
          const runIds = failed.flatMap((each) =>
            each.failedFor === reason ? [each.run] : [],
          );

          return { reason, runs: runIds.length, runIds };
        }),
      ),
      tallied: failed.length,
    };
  },
  driver: noting((names, observe) => {
    const facts = names.map((name, index) => {
      const { ending, failure } = ENDED[name];

      return factOf(endedRecord(`run_${index}`, { ending, failure }));
    });

    observe('reasons', {
      lines: inOrder(
        runFailureSummaries(facts).map(({ failure, runs, runIds }) => ({
          reason: failure ?? 'none given',
          runs,
          runIds,
        })),
      ),
      tallied: runTally(facts).failed,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'reasons',
      'each failed run under its reason',
      seen(observations, 'reasons'),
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
      law: 'each failed run under its reason',
      history: { enumerated: 1 },
      corrupt: saying('reasons', 'nothing'),
    },
  ],
});
