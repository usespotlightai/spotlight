// The four detectors that report the same trouble on several tasks, each told of a trouble in its own terms.
import { isDeepStrictEqual } from 'node:util';

import {
  checksAfterHandOverFindings,
  checksAfterHandOverSettling,
  checksReadSince,
  checksTasksToName,
} from '@maintenance/domain/services/usage-detectors/checks-after-hand-over';
import type { DigestDetection } from '@maintenance/domain/services/usage-detectors/digest-detection';
import { FAILING_TOOL_CALL_DETECTION } from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import {
  handOffBounceFindings,
  handOffBounceSettling,
  type HandOffRead,
} from '@maintenance/domain/services/usage-detectors/hand-off-bounce';
import { RETRY_LOOP_DETECTION } from '@maintenance/domain/services/usage-detectors/retry-loop';
import type {
  ReadRun,
  RunIdentity,
} from '@maintenance/domain/value-objects/digest-read';
import type { HandOffRun } from '@maintenance/domain/value-objects/hand-off-run';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// The same check, call, loop or pair of stations, or another one.
export type Which = 'one' | 'another';

export interface Trouble {
  readonly run: string;
  readonly task: string;
  readonly which: Which;
  readonly at: Date;
}

// Cut: more runs than Spotlight reads. Undigested: none of them read yet.
type Reading =
  | 'read'
  | 'cut'
  | 'undigested'
  | 'a quarter unread'
  | 'more unread';

interface Seen {
  readonly troubles: readonly Trouble[];
  readonly reading: Reading;
  readonly now: Date;
  // When a run began that is never judged, however few of its kind could be read.
  readonly outside: Date;
  // When a run began that is judged.
  readonly inside: Date;
  readonly judged: (trouble: Trouble) => boolean;
}

export const PROGRESS = {
  runs: 7,
  tasks: 5,
  waitingFor: 'window-end',
} as const;

const BUILD = { id: StationId.of('station_build'), name: 'Implementation' };
const REVIEW = { id: StationId.of('station_review'), name: 'Review' };
const DOCS = { id: StationId.of('station_docs'), name: 'Docs' };
const STATIONS = { one: REVIEW, another: DOCS } as const;

const CUT = { kind: 'cut', cap: { most: 2_000, of: 'runs' } } as const;

// Attempts judged, a quarter of them unread.
const JUDGED = 12;

const identityOf = ({ run, task, at }: Trouble): RunIdentity => ({
  runId: RunId.of(run),
  taskId: TaskId.of(task),
  beganAt: at,
});

const saidOf = (finding: UsageFinding) => ({
  subject: finding.subject,
  runs: finding.runs,
  tasks: finding.tasks,
  value: finding.measure.value,
  limit: finding.measure.threshold,
  from: finding.from.toISOString(),
  to: finding.to.toISOString(),
  afterFix: finding.summary.includes('since the fix'),
});

const listOf = (findings: readonly UsageFinding[]) => findings.map(saidOf);

// What a detector said, in short and as it said it.
interface Answer {
  readonly said: unknown;
  readonly whole: unknown;
}

// Whether two answers are the same down to the wording and the examples.
export const areTheSame = (one: Answer, other: Answer): boolean =>
  isDeepStrictEqual(one.whole, other.whole);

interface Asked {
  readonly tasks: readonly string[];
  readonly since: string;
}

export interface Detector {
  readonly readings: readonly Reading[];
  readonly subjects: Readonly<Record<Which, string>>;
  readonly found: (seen: Seen) => Answer;
  readonly settled: (seen: Seen, fixedAt: Date) => Answer;
  // Whose names it asks for, and since when it reads runs. Bounces name no task, and are read another way.
  readonly asks: ((seen: Seen, fixedAt: Date | null) => Asked) | null;
}

type Settled =
  | { readonly kind: 'over'; readonly finding: UsageFinding }
  | { readonly kind: string; readonly progress?: unknown };

const settledOf = (settled: Settled): Answer => ({
  said:
    'finding' in settled
      ? { kind: settled.kind, ...saidOf(settled.finding) }
      : settled,
  whole: settled,
});

const askedOf = (
  fixedAt: Date | null,
  input: {
    readonly since: (fixes: readonly Date[]) => Date;
    readonly tasks: (
      settling: readonly {
        readonly subject: string;
        readonly fixingSince: Date;
      }[],
    ) => readonly string[];
    readonly subject: string;
  },
): Asked => ({
  since: input.since(fixedAt ? [fixedAt] : []).toISOString(),
  tasks: [
    ...input.tasks(
      fixedAt ? [{ subject: input.subject, fixingSince: fixedAt }] : [],
    ),
  ].sort(),
});

const CHECKS = { one: 'npm run lint', another: 'npm test' } as const;

// The first change of a run and its last one both fail the check: one run.
const checksRead = ({ troubles, reading }: Seen) =>
  reading === 'cut'
    ? CUT
    : ({
        kind: 'read',
        failures: troubles.flatMap((each) =>
          ['first', 'last'].map((output) => ({
            ...identityOf(each),
            repository: 'acme/api',
            command: CHECKS[each.which],
            output,
          })),
        ),
      } as const);

const checks: Detector = {
  readings: ['read', 'cut'],
  subjects: {
    one: JSON.stringify(['acme/api', CHECKS.one]),
    another: JSON.stringify(['acme/api', CHECKS.another]),
  },
  found: (seen) => {
    const found = checksAfterHandOverFindings({
      station: BUILD,
      read: checksRead(seen),
      names: new Map(),
      now: seen.now,
    });

    return {
      said: found.kind === 'measured' ? listOf(found.findings) : found.kind,
      whole: found,
    };
  },
  settled: (seen, fixedAt) => {
    const [finding] = foundFirst((troubles, now) => {
      const found = checksAfterHandOverFindings({
        station: BUILD,
        read: checksRead({ ...seen, troubles, reading: 'read' }),
        names: new Map(),
        now,
      });

      return found.kind === 'measured' ? found.findings : [];
    }, fixedAt);

    return settledOf(
      checksAfterHandOverSettling({
        station: BUILD,
        read: checksRead(seen),
        names: new Map(),
        finding,
        progress: PROGRESS,
        fixingSince: fixedAt,
        now: seen.now,
      }),
    );
  },
  asks: (seen, fixedAt) =>
    askedOf(fixedAt, {
      since: (fixes) => checksReadSince(seen.now, fixes),
      tasks: (settling) =>
        checksTasksToName({
          read: checksRead(seen),
          now: seen.now,
          settling,
        }),
      subject: checks.subjects.one,
    }),
};

// The finding that the fix is for: the trouble on three tasks, before it.
const foundFirst = (
  findingsOf: (
    troubles: readonly Trouble[],
    now: Date,
  ) => readonly UsageFinding[],
  fixedAt: Date,
): readonly [UsageFinding] => {
  const finding = firstOf(
    findingsOf(
      ['x', 'y', 'z'].map((task) => ({
        run: `run_before_${task}`,
        task: `task_before_${task}`,
        which: 'one' as const,
        at: fixedAt,
      })),
      fixedAt,
    ),
  );

  if (!finding) {
    throw new Error('nothing to fix');
  }

  return [finding];
};

// Three runs in twelve is a quarter; four in thirteen is more.
const UNREAD = { 'a quarter unread': 3, 'more unread': 4 } as const;

const runsRead = (seen: Seen): readonly ReadRun[] => {
  const { reading, troubles } = seen;
  const own = troubles.map((each) => ({
    beganAt: each.at,
    attempts: 1,
    unread: 0,
  }));

  if (reading !== 'a quarter unread' && reading !== 'more unread') {
    return own;
  }

  const clean = JUDGED - 3 - troubles.filter(seen.judged).length;

  return [
    ...own,
    { beganAt: seen.inside, attempts: clean, unread: 0 },
    {
      beganAt: seen.inside,
      attempts: UNREAD[reading],
      unread: UNREAD[reading],
    },
    reading === 'more unread'
      ? { beganAt: seen.outside, attempts: 100, unread: 0 }
      : { beganAt: seen.outside, attempts: 100, unread: 100 },
  ];
};

const digests = <Item extends RunIdentity>(input: {
  readonly detection: DigestDetection<Item>;
  readonly subjects: Readonly<Record<Which, string>>;
  readonly itemOf: (trouble: Trouble) => Item;
}): Detector => {
  const { detection, itemOf } = input;
  const readOf = (seen: Seen) =>
    seen.reading === 'cut'
      ? CUT
      : seen.reading === 'undigested'
        ? ({ kind: 'undigested' } as const)
        : ({
            kind: 'read',
            runs: runsRead(seen),
            items: seen.troubles.map(itemOf),
          } as const);

  return {
    readings: ['read', 'cut', 'undigested', 'a quarter unread', 'more unread'],
    subjects: input.subjects,
    found: (seen) => {
      const found = detection.findings({
        station: BUILD,
        read: readOf(seen),
        names: new Map(),
        now: seen.now,
      });

      return {
        said:
          found.kind === 'measured'
            ? listOf(found.findings)
            : found.kind === 'unread'
              ? `${found.counts.unread} of ${found.counts.attempts} unread`
              : found.kind,
        whole: found,
      };
    },
    settled: (seen, fixedAt) => {
      const [finding] = foundFirst((troubles, now) => {
        const found = detection.findings({
          station: BUILD,
          read: readOf({ ...seen, troubles, reading: 'read' }),
          names: new Map(),
          now,
        });

        return found.kind === 'measured' ? found.findings : [];
      }, fixedAt);

      return settledOf(
        detection.settling({
          station: BUILD,
          read: readOf(seen),
          names: new Map(),
          finding,
          progress: PROGRESS,
          fixingSince: fixedAt,
          now: seen.now,
        }),
      );
    },
    asks: (seen, fixedAt) =>
      askedOf(fixedAt, {
        since: (fixes) => detection.readSince(seen.now, fixes),
        tasks: (settling) =>
          detection.tasksToName({
            read: readOf(seen),
            now: seen.now,
            settling,
          }),
        subject: input.subjects.one,
      }),
  };
};

const COMMANDS = { one: 'npm run build', another: 'npm test' } as const;
const ERROR = 'Error: Cannot find module "vitest"';

const calls = digests({
  detection: FAILING_TOOL_CALL_DETECTION,
  subjects: {
    one: JSON.stringify(['Bash', COMMANDS.one, ERROR]),
    another: JSON.stringify(['Bash', COMMANDS.another, ERROR]),
  },
  itemOf: (trouble) => ({
    ...identityOf(trouble),
    tool: 'Bash',
    command: COMMANDS[trouble.which],
    errorKind: ERROR,
    errorLine: ERROR,
    calls: 2,
    output: ERROR,
    stepsAfter: 10,
    costAfter: null,
  }),
});

const loops = digests({
  detection: RETRY_LOOP_DETECTION,
  subjects: {
    one: JSON.stringify(['Bash', COMMANDS.one]),
    another: JSON.stringify(['Bash', COMMANDS.another]),
  },
  itemOf: (trouble) => ({
    ...identityOf(trouble),
    tool: 'Bash',
    command: COMMANDS[trouble.which],
    input: null,
    occurrences: 2,
    longest: 4,
    calls: 7,
    cost: null,
  }),
});

// Work handed on and passed back at that moment.
const bounceOf = (
  { run, task, at }: Trouble,
  { from, to }: { readonly from: StationId; readonly to: StationId },
): HandOffRun[] => {
  const taskId = TaskId.of(task);

  return [
    {
      runId: RunId.of(`${run}_built`),
      taskId,
      stationId: from,
      beganAt: new Date(at.getTime() - 2),
      passed: { to, at },
      sentBackAt: null,
      cameBack: true,
    },
    {
      runId: RunId.of(run),
      taskId,
      stationId: to,
      beganAt: new Date(at.getTime() - 1),
      passed: { to: from, at },
      sentBackAt: null,
      cameBack: true,
    },
  ];
};

type PairOf = (which: Which) => {
  readonly from: StationId;
  readonly to: StationId;
};

// Another pair is sent back by another station, or once it is fixed, handed on by another.
const byReceiver: PairOf = (which) => ({
  from: BUILD.id,
  to: STATIONS[which].id,
});
const bySender: PairOf = (which) => ({
  from: which === 'one' ? BUILD.id : DOCS.id,
  to: REVIEW.id,
});

const bouncesRead = (
  { troubles, reading }: Pick<Seen, 'troubles' | 'reading'>,
  to: StationId,
  pairOf: PairOf,
): HandOffRead =>
  reading === 'cut'
    ? { kind: 'cut', to }
    : {
        kind: 'read',
        to,
        runs: troubles.flatMap((each) => bounceOf(each, pairOf(each.which))),
        triggers: new Map(),
      };

const bounces: Detector = {
  readings: ['read', 'cut'],
  subjects: { one: REVIEW.id.value, another: DOCS.id.value },
  found: (seen) => {
    const found = handOffBounceFindings({
      stations: [BUILD, REVIEW, DOCS],
      reads: [REVIEW, DOCS].map((each) =>
        bouncesRead(seen, each.id, byReceiver),
      ),
      reasons: [],
      now: seen.now,
    });

    const { findings, unmeasured } = found;

    return {
      said:
        unmeasured.length === 0
          ? listOf(findings)
          : unmeasured.length === 2 && findings.length === 0
            ? 'unmeasured'
            : 'partly measured',
      whole: found,
    };
  },
  settled: (seen, fixedAt) =>
    settledOf(
      handOffBounceSettling({
        pair: { from: BUILD, to: REVIEW },
        read: bouncesRead(seen, REVIEW.id, bySender),
        reasons: [],
        progress: PROGRESS,
        fixingSince: fixedAt,
        now: seen.now,
      }),
    ),
  asks: null,
};

export const DETECTORS = {
  'a check fails after hand-over': checks,
  'a tool call fails': calls,
  'a tool call is repeated': loops,
  'work bounces between stations': bounces,
} as const satisfies Record<string, Detector>;

export type DetectorName = keyof typeof DETECTORS;

export const DETECTOR_NAMES = [
  'a check fails after hand-over',
  'a tool call fails',
  'a tool call is repeated',
  'work bounces between stations',
] as const satisfies readonly DetectorName[];

export const subsets = <T>(items: readonly T[]): (readonly T[])[] =>
  items.reduce<(readonly T[])[]>(
    (all, item) => all.flatMap((each) => [each, [...each, item]]),
    [[]],
  );
