// The runs of each task as one trace, whatever order they are read in.
//
//   task 1 ended at 12, task 2 still running  // → task 2, task 1
//   a run read as running, then as ended      // → one run, ended
import { type EndedTraceRun, tracesOf } from '@insights/domain/services/traces';
import type { UnfinishedRun } from '@insights/domain/services/unfinished-runs';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

const ENDED = {
  'run 1 ended': {
    run: 'run 1',
    task: 'task 1',
    from: 9,
    to: 13,
    cost: 1,
    currency: 'USD',
  },
  'run 2 ended': {
    run: 'run 2',
    task: 'task 1',
    from: 11,
    to: 12,
    cost: 2,
    currency: 'EUR',
  },
  'run 3 ended': {
    run: 'run 3',
    task: 'task 2',
    from: 8,
    to: 12,
    cost: 4,
    currency: 'USD',
  },
  'run 4 ended': {
    run: 'run 4',
    task: 'task 2',
    from: 10,
    to: 12,
    cost: null,
    currency: null,
  },
} as const;
const RUNNING = {
  'run 1 running': { run: 'run 1', task: 'task 1', from: 9 },
  'run 5 running': { run: 'run 5', task: 'task 2', from: 14 },
} as const;

const READ = [
  'run 1 ended',
  'run 2 ended',
  'run 3 ended',
  'run 4 ended',
  'run 1 running',
  'run 5 running',
] as const;

type Read = (typeof READ)[number];

interface History {
  readonly read: readonly Read[];
  // Whether a filter may have left runs out, so the totals are read too.
  readonly filtered: boolean;
}

const HISTORIES: readonly History[] = orders(READ)
  .filter((read) => read.length <= 5)
  .flatMap((read) => [
    { read, filtered: true },
    ...(read.length <= 2 ? [{ read, filtered: false }] : []),
  ]);

// How many runs each task has in all, when a filter left some out. Runs that ended since are not in it yet.
const TOTALS = new Map([
  ['task 1', 7],
  ['task 2', 1],
]);

const isEnded = (read: Read): read is keyof typeof ENDED => read in ENDED;
const isRunning = (read: Read): read is keyof typeof RUNNING => read in RUNNING;

const endedRunOf = (read: keyof typeof ENDED): EndedTraceRun => {
  const { run, task, from, to, cost, currency } = ENDED[read];

  return {
    runId: run,
    taskId: task,
    stationId: 'station_1',
    openedBy: null,
    harness: 'claude-code',
    model: null,
    queuedAt: at(from),
    startedAt: at(from),
    endedAt: at(to),
    ms: null,
    cost: cost === null ? null : { amount: cost, currency },
    errors: 1,
    ending: 'completed',
    failure: null,
  };
};

const unfinishedRunOf = (read: keyof typeof RUNNING): UnfinishedRun => {
  const { run, task, from } = RUNNING[read];

  return {
    runId: run,
    taskId: task,
    lineId: 'line_1',
    stationId: 'station_1',
    openedBy: null,
    harness: 'claude-code',
    model: null,
    progress: 'in-progress',
    queuedAt: at(from),
    startedAt: null,
  };
};

oracleProperty({
  id: 'insights-traces',
  law: {
    statement:
      'Each task is one trace of its runs, the unfinished first and then the latest to end. It spans from its first run to its last to end, or has no end while one is unfinished, adds up errors, and adds up cost only in one currency. Traces with an unfinished run come first, then the latest. A run read both ways is listed once, as ended. Of runs that ended at the same moment the greater id comes first, and of such traces the lesser. The total counts runs a filter left out.',
    authority:
      "traces.spec.ts: 'groups runs by task, the latest first, and adds up their errors and cost', 'puts a task with an unfinished run first, with no end', 'lists a run once when it ended between the two reads, as ended', 'gives no cost where prices are in more than one currency', and 'counts every run of the task when a filter left some out'. The order of what ended at the same moment is traces.ts's own.",
    limits: 'Two tasks, with two ended runs each.',
  },
  owns: [
    'src/contexts/insights/domain/services/traces.ts#tracesOf',
    'src/contexts/insights/domain/services/traces.ts#traceOf',
    'src/contexts/insights/domain/services/traces.ts#newestFirst',
    'src/contexts/insights/domain/services/measures.ts#spendingOf',
  ],
  histories: HISTORIES,
  label: ({ read, filtered }) =>
    [...(filtered ? [] : ['no filter']), ...read].join(', ') || 'no runs',
  resolve: (history) => history,
  model: ({ read, filtered }) => {
    const ended = READ.filter(isEnded).filter((each) => read.includes(each));
    const running = READ.filter(isRunning)
      .filter((each) => read.includes(each))
      .filter(
        (each) =>
          !ended.some((other) => ENDED[other].run === RUNNING[each].run),
      );

    return ['task 1', 'task 2']
      .flatMap((task) => {
        const done = ended
          .map((each) => ENDED[each])
          .filter((each) => each.task === task)
          .sort(
            (one, other) =>
              other.to - one.to || Number(other.run > one.run) * 2 - 1,
          );
        const open = running
          .map((each) => RUNNING[each])
          .filter((each) => each.task === task);

        if (done.length + open.length === 0) {
          return [];
        }

        const priced = done.filter((each) => each.cost !== null);
        const currencies = new Set(priced.map((each) => each.currency));

        return [
          {
            task,
            runs: [
              ...open.map((each) => `${each.run} running`),
              ...done.map((each) => `${each.run} ended`),
            ],
            total:
              filtered && task === 'task 1' ? 7 : open.length + done.length,
            from: Math.min(...[...open, ...done].map((each) => each.from)),
            to: open.length > 0 ? null : (done[0]?.to ?? null),
            latest: Math.max(
              ...open.map((each) => each.from),
              ...done.map((each) => each.to),
            ),
            errors: done.length,
            cost:
              currencies.size === 1
                ? priced.reduce((sum, each) => sum + each.cost, 0)
                : null,
            priced: priced.length,
            unpriced: done.length - priced.length,
          },
        ];
      })
      .sort(
        (one, other) =>
          Number(other.to === null) - Number(one.to === null) ||
          other.latest - one.latest,
      )
      .map(({ latest: _latest, ...trace }) => ({
        ...trace,
        took: trace.to === null ? null : trace.to - trace.from,
      }));
  },
  driver: noting(({ read, filtered }, observe) => {
    observe(
      'traces',
      tracesOf(
        read.filter(isEnded).map(endedRunOf),
        read.filter(isRunning).map(unfinishedRunOf),
        filtered ? TOTALS : null,
      ).map((each) => ({
        task: each.taskId,
        runs: each.runs.map(
          (run) =>
            `${run.runId} ${run.kind === 'unfinished' ? 'running' : 'ended'}`,
        ),
        total: each.total,
        took: each.ms === null ? null : each.ms / 3_600_000,
        from: each.startedAt.getUTCHours(),
        to: each.endedAt?.getUTCHours() ?? null,
        errors: each.errors,
        cost: each.spending.spend?.amount ?? null,
        priced: each.spending.priced,
        unpriced: each.spending.unpriced,
      })),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'traces',
      'one trace for each task, the latest first',
      seen(observations, 'traces'),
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
      law: 'one trace for each task, the latest first',
      history: { enumerated: 1 },
      corrupt: saying('traces', 'nothing'),
    },
  ],
});
