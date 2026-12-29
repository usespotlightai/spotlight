// When a run's work came back to its station: the end of the next completed run of the task there.
//
//   run ended at 10, a later one there at 12                      // → 12
//   the same, but Spotlight sent it back at 11 for a moved base   // → it did not come back
import { RunRecord } from '@insights/domain/aggregates/run-record.aggregate';
import { followedAtOf } from '@insights/domain/services/followed-run';
import { StationPass } from '@insights/domain/value-objects/station-pass.vo';
import { endOf, WORKSPACE } from '@insights/runs.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const at = (hour: number): Date =>
  new Date(Date.UTC(2026, 8, 30) + hour * 3_600_000);

// The run ended at 10. Each of the others queued two hours before it ended.
const OTHERS = {
  'completed at 13': { ended: 13 },
  'completed at 15': { ended: 15 },
  'completed at 9': { ended: 9 },
  'failed at 12': { ended: 12, ending: 'failed' },
  'superseded at 12': { ended: 12, superseded: true },
  'at another station at 12': { ended: 12, stationId: 'station_2' },
  'of another task at 12': { ended: 12, taskId: 'task_2' },
  'in another workspace at 12': { ended: 12, workspace: 'ws_2' },
  // The run itself is named "run": the greater id is the later run.
  'a run at 10': { ended: 10 },
  'then at 10': { ended: 10 },
} as const;

// One as the run ends, one as the next run queued, and one before that run started.
const CONFLICTS = [10, 10.5, 11, 11.5] as const;
// When a run elsewhere passed the task to a station.
const PASSES = {
  'sent back at 10.75': { hour: 10.75, to: 'station_1' },
  'passed on at 10.75': { hour: 10.75, to: 'station_3' },
} as const;

type Other = keyof typeof OTHERS;
type Pass = keyof typeof PASSES;

const OTHER_NAMES = [
  'completed at 13',
  'completed at 15',
  'completed at 9',
  'failed at 12',
  'superseded at 12',
  'at another station at 12',
  'of another task at 12',
  'in another workspace at 12',
] as const satisfies readonly Other[];
const TIED = ['a run at 10', 'then at 10'] as const satisfies readonly Other[];
const PASS_NAMES = [
  'sent back at 10.75',
  'passed on at 10.75',
] as const satisfies readonly Pass[];

const subsets = <T,>(items: readonly T[]): (readonly T[])[] =>
  items.reduce<(readonly T[])[]>(
    (all, item) => [...all, ...all.map((each) => [...each, item])],
    [[]],
  );

const recordOf = (
  name: string,
  change: {
    readonly ended: number;
    readonly ending?: 'failed';
    readonly superseded?: boolean;
    readonly stationId?: string;
    readonly taskId?: string;
    readonly workspace?: string;
  },
): RunRecord => {
  const ended = RunRecord.empty(
    RunId.of(name),
    WorkspaceId.of(change.workspace ?? WORKSPACE.value),
  ).recordEnd(
    endOf({
      endedAt: at(change.ended),
      queuedAt: at(change.ended - 2),
      startedAt: at(change.ended - 1),
      ending: change.ending ?? 'completed',
      stationId: change.stationId ?? 'station_1',
      taskId: change.taskId ?? 'task_1',
    }),
  );

  return change.superseded === true
    ? ended.supersededByItsTask(at(change.ended))
    : ended;
};

const hourOf = (when: Date | null): number | null =>
  when && when.getUTCHours() + when.getUTCMinutes() / 60;

interface History {
  readonly others: readonly Other[];
  readonly conflicts: readonly (typeof CONFLICTS)[number][];
  readonly passes: readonly Pass[];
  // Whether the run itself has not ended yet.
  readonly open: boolean;
}

const HISTORIES: readonly History[] = [
  ...subsets([...TIED, 'completed at 13'] as const).flatMap((others) => [
    { others, conflicts: [], passes: [], open: false },
    { others, conflicts: [], passes: [], open: true },
  ]),
  ...subsets(OTHER_NAMES).flatMap((others) =>
    subsets(CONFLICTS).flatMap((conflicts) =>
      subsets(PASS_NAMES).map((passes) => ({
        others,
        conflicts,
        passes,
        open: false,
      })),
    ),
  ),
];

oracleProperty({
  id: 'insights-followed-runs',
  law: {
    statement:
      'The work of a run came back when the next completed run of its task at its station ended. It did not when, after the run ended and before that next one was queued, its base moved into a conflict, unless a run elsewhere sent it back after that conflict. Of runs that ended at the same moment, the one with the greater id is the later. A run that has not ended is not followed.',
    authority:
      "followed-run.spec.ts: 'reads when the station’s next completed run on the task ended', 'is not followed by the run its work came back for because its base moved after the push', 'is still followed when a run elsewhere sent the work back after the conflict, and not when it passed it on elsewhere', 'is still followed when the base moved only before the run ended, or after its work came back', 'lets the run of the greater id follow a run that ended at the same moment', and 'is null for a run that has not ended'.",
    limits: 'Not runs without a queue time.',
  },
  owns: ['src/contexts/insights/domain/services/followed-run.ts#followedAtOf'],
  histories: HISTORIES,
  label: ({ others, conflicts, passes, open }) =>
    [
      ...(open ? ['not ended'] : []),
      ...others,
      ...conflicts.map((each) => `conflict at ${each}`),
      ...passes,
    ].join(', ') || 'nothing',
  resolve: (history) => history,
  model: ({ others, conflicts, passes, open }) => {
    if (open) {
      return null;
    }
    if (others.includes('then at 10')) {
      return 10;
    }

    const next = others.includes('completed at 13')
      ? 13
      : others.includes('completed at 15')
        ? 15
        : null;

    if (next === null) {
      return null;
    }

    const forTheBase = conflicts.some(
      (each) =>
        each > 10 &&
        each <= next - 2 &&
        !(passes.includes('sent back at 10.75') && each < 10.75),
    );

    return forTheBase ? null : next;
  },
  driver: noting(({ others, conflicts, passes, open }, observe) => {
    const run = open
      ? RunRecord.empty(RunId.of('run'), WORKSPACE)
      : recordOf('run', { ended: 10 });
    const records = [
      // The latest first, as they can be read in any order.
      ...[...others].reverse().map((each) => recordOf(each, OTHERS[each])),
      run,
      ...passes.map((each) =>
        recordOf(each, { ended: 10.7, stationId: 'station_2' }).passTo(
          StationPass.of(StationId.of(PASSES[each].to), at(PASSES[each].hour)),
        ),
      ),
    ];

    observe('came back', hourOf(followedAtOf(run, records, conflicts.map(at))));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'came back',
      'when the next completed run there ended',
      seen(observations, 'came back'),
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
      law: 'when the next completed run there ended',
      history: { enumerated: 1 },
      corrupt: saying('came back', 'nothing'),
    },
  ],
});
