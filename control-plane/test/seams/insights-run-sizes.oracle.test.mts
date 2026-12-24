// How big a run was, and which unfinished runs a filter shows.
//
//   51 lines        // → medium
//   none, 20 steps  // → small
import { type RunFilter } from '@insights/domain/services/run-filter';
import { sizeOf } from '@insights/domain/services/run-size';
import {
  type UnfinishedRun,
  unfinishedMatching,
} from '@insights/domain/services/unfinished-runs';
import { usageOf } from '@insights/runs.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const COUNTS = [0, 1, 20, 21, 50, 51, 80, 81, 400, 401] as const;

const ANY: RunFilter = {
  lineId: null,
  stationId: null,
  outcome: null,
  harness: null,
  model: { kind: 'any' },
  repository: { kind: 'any' },
  fingerprint: null,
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
  askedWithin: null,
};

const runOf = (runId: string, over: Partial<UnfinishedRun>): UnfinishedRun => ({
  runId,
  taskId: 'task_1',
  lineId: 'line_1',
  stationId: 'station_1',
  openedBy: 'user_ada',
  harness: 'claude-code',
  model: null,
  progress: 'in-progress',
  queuedAt: new Date(Date.UTC(2026, 8, 30)),
  startedAt: null,
  ...over,
});

const UNFINISHED = [
  runOf('plain', {}),
  runOf('another line', { lineId: 'line_2' }),
  runOf('another station', { stationId: 'station_2' }),
  runOf('another harness', { harness: 'codex' }),
  runOf('another task', { taskId: 'task_2' }),
  runOf('nobody', { openedBy: null }),
];

// What each filter leaves out of the unfinished runs.
const FILTERS = {
  none: { by: {}, leavesOut: [] },
  line: { by: { lineId: 'line_1' }, leavesOut: ['another line'] },
  station: { by: { stationId: 'station_1' }, leavesOut: ['another station'] },
  harness: { by: { harness: 'claude-code' }, leavesOut: ['another harness'] },
  task: { by: { taskIds: ['task_1'] }, leavesOut: ['another task'] },
  person: { by: { personId: 'user_ada' }, leavesOut: ['nobody'] },
} as const satisfies Record<
  string,
  { by: Partial<RunFilter>; leavesOut: readonly string[] }
>;

// Each filter that only an ended run can meet.
const WINDOW = { from: new Date(0), to: new Date(1) };
const ENDED_ONLY: readonly Partial<RunFilter>[] = [
  { outcome: 'failed' },
  { model: { kind: 'none' } },
  { repository: { kind: 'none' } },
  { fingerprint: 'a' },
  { day: WINDOW },
  { week: WINDOW },
  { skillEnabled: 'review' },
  { skillUsed: 'review' },
  { server: 'linear' },
  { serverFailed: 'linear' },
  { failedAfter: 'run_1' },
  { dismissedTool: 'create_issue' },
  { dismissedServer: { kind: 'none' } },
  { pullRequestState: 'merged' },
  { humanAction: 'accepted' },
  { resolution: 'accepted' },
  { askedWithin: WINDOW },
];

const FILTER_NAMES = [
  'none',
  'line',
  'station',
  'harness',
  'task',
  'person',
] as const satisfies readonly (keyof typeof FILTERS)[];

oracleProperty({
  id: 'insights-run-sizes',
  law: {
    statement:
      'A run is small up to 50 changed lines, medium up to 400 and large past that. One that changed none goes by its steps: 20 and 80. A filter shows the unfinished runs that meet all of it, and none when only an ended run can.',
    authority:
      "run-size.spec.ts: 'tells a run’s size by the lines its changes removed and added' and 'tells a run that changed no lines by its steps'. insights-traces.response.dto.ts: 'How many runs match the filter: those that ended in the range, and those that are unfinished'.",
    limits: 'Two filters at once.',
  },
  owns: [
    'src/contexts/insights/domain/services/run-size.ts#sizeOf',
    'src/contexts/insights/domain/services/unfinished-runs.ts#unfinishedMatching',
    'src/contexts/insights/domain/services/unfinished-runs.ts#matches',
    'src/contexts/insights/domain/services/run-filter.ts#narrowsEndedOnly',
  ],
  histories: [
    ...COUNTS.flatMap((lines) =>
      COUNTS.map((steps) => ({ lines, steps, filters: [] })),
    ),
    ...FILTER_NAMES.flatMap((one) =>
      FILTER_NAMES.map((other) => ({
        lines: 0,
        steps: 0,
        filters: [one, other],
      })),
    ),
  ],
  label: ({ lines, steps, filters }) =>
    filters.join(' and ') || `${lines} lines, ${steps} steps`,
  resolve: (history) => history,
  model: ({ lines, steps, filters }) => {
    const [count, small, medium] =
      lines > 0 ? [lines, 50, 400] : [steps, 20, 80];
    const out = filters.map(
      (each: (typeof FILTER_NAMES)[number]) => FILTERS[each].leavesOut,
    );

    return {
      endedOnly: 0,
      size: count <= small ? 'small' : count <= medium ? 'medium' : 'large',
      shown: UNFINISHED.map((each) => each.runId).filter(
        (run) => !out.some((each) => each.some((one) => one === run)),
      ),
    };
  },
  driver: noting(({ lines, steps, filters }, observe) => {
    const filter = filters.reduce<RunFilter>(
      (all, each: (typeof FILTER_NAMES)[number]) => ({
        ...all,
        ...FILTERS[each].by,
      }),
      ANY,
    );

    observe('run', {
      endedOnly: ENDED_ONLY.flatMap((each) =>
        unfinishedMatching(UNFINISHED, { ...filter, ...each }),
      ).length,
      size: sizeOf(usageOf({ changedLines: lines, steps })),
      shown: unfinishedMatching(UNFINISHED, filter).map((each) => each.runId),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'run',
      'by its lines, then its steps',
      seen(observations, 'run'),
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
      law: 'by its lines, then its steps',
      history: { enumerated: 1 },
      corrupt: saying('run', 'nothing'),
    },
  ],
});
