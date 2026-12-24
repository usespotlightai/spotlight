// Whether a fix ended a trouble that was on several tasks: a check that failed after hand-over, a tool call that
// failed or was repeated, or work that bounced between two stations.
//
//   14 days after the fix, on two tasks  // → ended
//   5 days after the fix, on three tasks // → open again
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  areTheSame,
  DETECTOR_NAMES,
  DETECTORS,
  type Detector,
  PROGRESS,
  subsets,
  type Trouble,
  type Which,
} from './maintenance-usage-troubles';

const FIXED = new Date('2026-11-29T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60_000;
const after = (days: number, ms = 0): Date =>
  new Date(FIXED.getTime() + days * DAY_MS + ms);

const on = (task: string, at: Date, which: Which = 'one'): Trouble => ({
  run: `run_${task}_${which}_${at.getTime()}`,
  task: `task_${task}`,
  which,
  at,
});

interface Happening {
  readonly troubles: readonly Trouble[];
  readonly counts: boolean;
}

const HAPPENINGS = {
  'on D as it was fixed': { troubles: [on('d', FIXED)], counts: false },
  'on A just after': { troubles: [on('a', after(0, 1))], counts: true },
  'on B after 5 days': { troubles: [on('b', after(5))], counts: true },
  'on A again': { troubles: [on('a', after(6))], counts: true },
  'on F after 7 days': { troubles: [on('f', after(7))], counts: true },
  'another on three tasks': {
    troubles: ['a', 'b', 'g'].map((task) => on(task, after(3), 'another')),
    counts: false,
  },
  'on C after 14 days': { troubles: [on('c', after(14))], counts: true },
  'on E just past 14 days': {
    troubles: [on('e', after(14, 1))],
    counts: false,
  },
} as const satisfies Record<string, Happening>;

type Name = keyof typeof HAPPENINGS;

const EARLY = [
  'on D as it was fixed',
  'on A just after',
  'on B after 5 days',
  'on A again',
  'on F after 7 days',
  'another on three tasks',
] as const satisfies readonly Name[];

// What can have happened by then.
const MOMENTS = {
  'just before 14 days': { now: after(14, -1), names: EARLY },
  'at 14 days': { now: after(14), names: [...EARLY, 'on C after 14 days'] },
  'after 16 days': {
    now: after(16),
    names: [...EARLY, 'on C after 14 days', 'on E just past 14 days'],
  },
} as const satisfies Record<
  string,
  { readonly now: Date; readonly names: readonly Name[] }
>;

const MOMENT_NAMES = [
  'just before 14 days',
  'at 14 days',
  'after 16 days',
] as const satisfies readonly (keyof typeof MOMENTS)[];

// 14 days before that moment, or the fix if that is earlier.
const SINCE = {
  'just before 14 days': after(0, -1),
  'at 14 days': FIXED,
  'after 16 days': FIXED,
} as const;

const LIMIT = 3;
const THE_SAME =
  'the same finding, word for word, whatever order the runs come in';

oracleProperty({
  id: 'maintenance-troubles-after-fix',
  law: {
    statement:
      'A fixed trouble opens again once it was on three tasks after the fix and within 14 days of it, whatever order its runs are read in. When the 14 days end with fewer, it has ended; until then Spotlight waits, and says on how many runs and tasks it was. When it could not read all the runs, or not even three quarters of them, it waits where it was, and cannot tell once the 14 days end. Only the tasks of a trouble that opens again are asked for their names, and runs are read since the fix, or for 14 days when that is longer.',
    authority:
      "FAILING_TOOL_CALL_TASK: 'Spotlight watches this call for 14 days. The pattern settles when the call fails this way on fewer than 3 tasks in that time, and opens again when it fails on 3 or more.' CHECKS_AFTER_HAND_OVER_TASK and RETRY_LOOP_TASK state the same rule in their own terms. hand-off-bounce.spec.ts: 'keeps waiting where it was on a read cut short before the window ends' and 'cannot compare on a read cut short once the window ends'. retry-loop.spec.ts: 'names only the tasks it shows, and reads back to the oldest fix it settles, or 14 days'. The generated test it replaces: 'resolves once the window ends under 3 tasks, and never waits past it'.",
    limits:
      'A bounce is handed on and passed back at one moment here; one that a fix falls in the middle of is in hand-off-bounce.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/digest-detection.ts#digestDetection',
    'src/contexts/maintenance/domain/services/usage-detectors/checks-after-hand-over.ts#checksAfterHandOverSettling',
    'src/contexts/maintenance/domain/services/usage-detectors/checks-after-hand-over.ts#afterFixOf',
    'src/contexts/maintenance/domain/services/usage-detectors/hand-off-bounce.ts#handOffBounceSettling',
    'src/contexts/maintenance/domain/services/usage-detectors/hand-off-bounce.ts#ofPair',
  ],
  histories: DETECTOR_NAMES.flatMap((detector) => {
    const { readings }: Detector = DETECTORS[detector];

    return readings.flatMap((reading) =>
      MOMENT_NAMES.flatMap((moment) =>
        subsets<Name>(MOMENTS[moment].names).map((names) => ({
          detector,
          reading,
          moment,
          names,
        })),
      ),
    );
  }),
  label: ({ detector, reading, moment, names }) =>
    `${detector}, ${reading} ${moment}: ${names.join('; ') || 'never again'}`,
  resolve: (history) => history,
  model: ({ detector, reading, moment, names }) => {
    const { asks }: Detector = DETECTORS[detector];
    const asked = (tasks: readonly string[]) =>
      asks && { since: SINCE[moment].toISOString(), tasks: [...tasks].sort() };
    const ended = moment !== 'just before 14 days';

    if (reading !== 'read' && reading !== 'a quarter unread') {
      return {
        settled: ended
          ? { kind: 'incomparable' }
          : { kind: 'waiting', progress: PROGRESS },
        asks: asked([]),
      };
    }

    const counted = names
      .filter((each) => HAPPENINGS[each].counts)
      .flatMap((each): readonly Trouble[] => HAPPENINGS[each].troubles);
    const tasks = new Set(counted.map((each) => each.task)).size;
    const times = counted.map((each) => each.at.getTime());

    if (tasks >= LIMIT) {
      return {
        asks: asked([...new Set(counted.map((each) => each.task))]),
        settled: {
          kind: 'over',
          subject: DETECTORS[detector].subjects.one,
          runs: counted.length,
          tasks,
          value: tasks,
          limit: LIMIT,
          from: new Date(Math.min(...times)).toISOString(),
          to: new Date(Math.max(...times)).toISOString(),
          afterFix: true,
        },
      };
    }

    return {
      asks: asked([]),
      settled: ended
        ? { kind: 'under' }
        : {
            kind: 'waiting',
            progress: { runs: counted.length, tasks, waitingFor: 'window-end' },
          },
    };
  },
  driver: noting(({ detector, reading, moment, names }, observe) => {
    const { settled, asks }: Detector = DETECTORS[detector];
    const all = {
      troubles: names
        .flatMap((each): readonly Trouble[] => HAPPENINGS[each].troubles)
        .reverse(),
      reading,
      now: MOMENTS[moment].now,
      inside: after(4),
      outside: FIXED,
      judged: ({ at }: Trouble) => at > FIXED && at <= after(14),
    };
    // Nothing had happened in the 14 days before the fix: only what came after it is named.
    const named = asks?.({ ...all, now: after(0, -1) }, FIXED);

    const answer = settled(all, FIXED);

    observe('settled', answer.said);
    observe(
      'the same',
      areTheSame(
        settled({ ...all, troubles: [...all.troubles].reverse() }, FIXED),
        answer,
      ),
    );
    observe(
      'asks',
      asks && { tasks: named?.tasks, since: asks(all, FIXED).since },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'settled',
      'ended on fewer than three tasks in 14 days',
      seen(observations, 'settled'),
      expected.settled,
    ) ??
    differs('the same', THE_SAME, seen(observations, 'the same'), true) ??
    differs(
      'asks',
      'names asked only of the tasks it was reported on, read far enough back',
      seen(observations, 'asks'),
      expected.asks,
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
      name: 'it says something else',
      law: 'ended on fewer than three tasks in 14 days',
      history: { enumerated: 1 },
      corrupt: saying('settled', { kind: 'something else' }),
    },
    {
      name: 'the order of the runs changes the finding',
      law: THE_SAME,
      history: { enumerated: 1 },
      corrupt: saying('the same', false),
    },
    {
      name: 'other names are asked for',
      law: 'names asked only of the tasks it was reported on, read far enough back',
      history: { enumerated: 1 },
      corrupt: saying('asks', 'something else'),
    },
  ],
});
