// When two patterns of a line show the same cause, from what was seen of them alone.
//
//   the same command fails at one station, on a common task     // → the same
//   it fails for one, and the other repeats it                  // → the same
//   the same command, at two stations or on other tasks         // → not
//   two common runs                                             // → the same
//   three common tasks, more than half of all, at one station   // → the same
//   two patterns of what people corrected                       // → never from this
import type {
  Pattern,
  PatternEvidence,
  PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { overlapOf } from '@maintenance/domain/services/pattern-links';
import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import type {
  NamedTask,
  UsageExample,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- Two patterns ----

const LONG = `pnpm test ${'a'.repeat(60)}`;

const SEEN = {
  'was corrected': null,
  'costs much': null,
  'fails pnpm test': ['Bash', 'pnpm test', 'exit 1'],
  'fails PNPM  Test': ['Bash', ' PNPM  Test', 'exit 2'],
  'repeats pnpm test': ['Bash', 'pnpm test'],
  'fails a long command': ['Bash', LONG, 'exit 1'],
  'fails a tool without a command': ['Read'],
  'fails gh pr create, signed out': [
    'Bash',
    'gh pr create --fill',
    'please run gh auth login',
  ],
  'fails the handover, no pull request': [
    'Bash',
    'spotlight handover',
    'the task has no pull request',
  ],
  'fails gh api, signed out': [
    'Bash',
    'gh api user',
    'please run gh auth login',
  ],
} as const satisfies Readonly<Record<string, readonly string[] | null>>;

type What = keyof typeof SEEN;

const WHATS = [
  'was corrected',
  'costs much',
  'fails pnpm test',
  'fails PNPM  Test',
  'repeats pnpm test',
  'fails a long command',
  'fails a tool without a command',
  'fails gh pr create, signed out',
  'fails the handover, no pull request',
  'fails gh api, signed out',
] as const satisfies readonly What[];

interface History {
  readonly one: What;
  readonly other: What;
  readonly sameStation: boolean;
  // How many tasks and runs both were seen on, and how many tasks only the other was.
  readonly tasks: number;
  readonly runs: number;
  readonly more: number;
}

const HISTORIES: readonly History[] = WHATS.flatMap((one) =>
  WHATS.flatMap((other) =>
    [true, false].flatMap((sameStation) =>
      [0, 1, 2, 3, 4].flatMap((tasks) =>
        [0, 1, 2].flatMap((runs) =>
          // A common run is one of a common task.
          runs > tasks
            ? []
            : [0, 2, 3].map((more) => ({
                one,
                other,
                sameStation,
                tasks,
                runs,
                more,
              })),
        ),
      ),
    ),
  ),
);

// ---- The model ----

const PULL_REQUEST: ReadonlySet<What> = new Set([
  'fails gh pr create, signed out',
  'fails the handover, no pull request',
]);

// The command as people read it, by what was seen first.
const COMMANDS: Readonly<Partial<Record<What, readonly [string, string]>>> = {
  'fails pnpm test': ['pnpm test', 'pnpm test'],
  'fails PNPM  Test': ['pnpm test', ' PNPM  Test'],
  'repeats pnpm test': ['pnpm test', 'pnpm test'],
  'fails a long command': ['long', `pnpm test ${'a'.repeat(50)}…`],
  'fails a tool without a command': ['Read', 'Read'],
};

const expectedOf = ({
  one,
  other,
  sameStation,
  tasks,
  runs,
  more,
}: History): string | null => {
  const corrected = [one, other].filter((each) => each === 'was corrected');

  if (corrected.length === 2) {
    return null;
  }

  if (sameStation && PULL_REQUEST.has(one) && PULL_REQUEST.has(other)) {
    return 'Same fault: the runs do not open the pull request through Spotlight';
  }

  if (
    sameStation &&
    one === 'fails gh api, signed out' &&
    other === 'fails gh api, signed out'
  ) {
    return 'Same fault: the runs do not reach GitHub through Spotlight’s tools';
  }

  const left = COMMANDS[one];
  const right = COMMANDS[other];

  if (sameStation && tasks > 0 && left && right && left[0] === right[0]) {
    return `Same failing command, ${left[1]}, on the same tasks`;
  }

  // What people corrected names no runs.
  if (runs === 2 && corrected.length === 0) {
    return 'Seen in the same 2 runs';
  }

  return sameStation && tasks >= 3 && tasks > more
    ? `Seen on the same ${tasks} tasks`
    : null;
};

// ---- The driver ----

const detectorOf = (what: What): UsageDetector => {
  if (what === 'repeats pnpm test') {
    return 'retry-loop';
  }

  return SEEN[what] === null ? 'cost-outlier' : 'failing-tool-call';
};

const patternOf = (
  what: What,
  station: string,
  tasks: readonly string[],
): Pattern => {
  const stationId = StationId.of(station);
  const taskIds = tasks.map((each) => TaskId.of(each));

  if (what === 'was corrected') {
    return partial<Pattern>({
      source: 'corrections',
      stations: [stationId],
      evidence: partial<PatternEvidence & { readonly source: 'corrections' }>({
        source: 'corrections',
        members: taskIds.map((taskId) => partial<PatternMember>({ taskId })),
      }),
    });
  }

  const call = SEEN[what];

  return partial<Pattern>({
    source: 'usage',
    stations: [stationId],
    evidence: partial<PatternEvidence & { readonly source: 'usage' }>({
      source: 'usage',
      detector: detectorOf(what),
      stationId,
      finding: partial<UsageFinding>({
        // A finding of another kind names its subject as well.
        subject: JSON.stringify(call ?? ['Bash', 'pnpm test', 'exit 1']),
        namedTasks: taskIds.map((taskId) => partial<NamedTask>({ taskId })),
        examples: [],
      }),
    }),
  });
};

const withRuns = (
  pattern: Pattern,
  runs: readonly string[],
  tasks: readonly string[],
): Pattern => {
  const { evidence } = pattern;

  return evidence.source === 'corrections'
    ? pattern
    : partial<Pattern>({
        source: 'usage',
        stations: pattern.stations,
        evidence: {
          ...evidence,
          finding: partial<UsageFinding>({
            subject: evidence.finding.subject,
            // The examples name their tasks themselves.
            namedTasks: evidence.finding.namedTasks.slice(runs.length),
            examples: runs.map((run, at) =>
              partial<UsageExample>({
                runId: RunId.of(run),
                taskId: TaskId.of(tasks[at]),
              }),
            ),
          }),
        },
      });
};

oracleProperty({
  id: 'maintenance-same-cause',
  law: {
    statement:
      'Two patterns show the same cause when, at one station, they fail in the same way to use what Spotlight does for them, or the same command fails or is repeated on a common task, however it is spaced or capitalised. They also do when two common runs show both, or when three common tasks at one station do and those are more than half of all their tasks. The reason says which, and shows at most 60 characters of the command. Two patterns of what people corrected are never compared by this.',
    authority:
      "pattern-links.spec.ts: 'links a failing command and the retry loop on it, at the same station, by the command (R7-7)', 'does not link the same command at another station, or on other tasks', 'links two patterns seen in the same runs, or on most of the same tasks', 'never links two patterns of corrections: grouping compares what they say' and 'does not link the same fault at another station'.",
    limits:
      'At most four common tasks, two common runs, and three more tasks of the other pattern. Which errors count as a fault with a tool of Spotlight is in spotlight-tool-faults.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/pattern-links.ts#overlapOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#evidenceOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#sharedOf',
    'src/contexts/maintenance/domain/services/pattern-links.ts#normalized',
    'src/contexts/maintenance/domain/services/pattern-links.ts#shown',
  ],
  histories: HISTORIES,
  label: ({ one, other, sameStation, tasks, runs, more }) =>
    `one ${one}, the other ${other}, at ${sameStation ? 'one station' : 'two stations'}; ${tasks} common tasks, ${runs} common runs, ${more} more tasks`,
  model: expectedOf,
  driver: noting(({ one, other, sameStation, tasks, runs, more }, observe) => {
    const common = Array.from({ length: tasks }, (_, at) => `task_${at}`);
    const extra = Array.from({ length: more }, (_, at) => `other_task_${at}`);
    const shared = Array.from({ length: runs }, (_, at) => `run_${at}`);
    const oneOf = withRuns(
      patternOf(one, 'station_build', common),
      shared,
      common,
    );
    const otherOf = withRuns(
      patternOf(other, sameStation ? 'station_build' : 'station_review', [
        ...common,
        ...extra,
      ]),
      shared,
      common,
    );

    observe('why', overlapOf(oneOf, otherOf));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'why',
      'the same cause only when what was seen shows it',
      seen(observations, 'why'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'two patterns of corrections show the same cause',
      law: 'the same cause only when what was seen shows it',
      history: { enumerated: 0 },
      corrupt: saying('why', 'Seen in the same 2 runs'),
    },
  ],
});
