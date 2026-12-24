// Whether the same trouble on several tasks is reported: a check that fails after hand-over, a tool call that
// fails or is repeated, or work that bounces between two stations.
//
//   npm test fails on tasks A, B and C this week  // → one finding on 3 tasks
//   npm test fails on tasks A and B, twice on A   // → none
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  areTheSame,
  DETECTOR_NAMES,
  DETECTORS,
  type Detector,
  subsets,
  type Trouble,
  type Which,
} from './maintenance-usage-troubles';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60_000;
const ago = (days: number, ms = 0): Date =>
  new Date(NOW.getTime() - days * DAY_MS - ms);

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
  'on A now': { troubles: [on('a', NOW)], counts: true },
  'on B yesterday': { troubles: [on('b', ago(1))], counts: true },
  'on C 14 days ago': { troubles: [on('c', ago(14))], counts: true },
  'on A again': { troubles: [on('a', ago(2))], counts: true },
  'on D just over 14 days ago': {
    troubles: [on('d', ago(14, 1))],
    counts: false,
  },
  'on E just after now': { troubles: [on('e', ago(0, -1))], counts: false },
  'another on three tasks': {
    troubles: ['a', 'b', 'f'].map((task) => on(task, ago(3), 'another')),
    counts: true,
  },
} as const satisfies Record<string, Happening>;

type Name = keyof typeof HAPPENINGS;

const NAMES = [
  'on A now',
  'on B yesterday',
  'on C 14 days ago',
  'on A again',
  'on D just over 14 days ago',
  'on E just after now',
  'another on three tasks',
] as const satisfies readonly Name[];

const LIMIT = 3;
const THE_SAME =
  'the same finding, word for word, whatever order the runs come in';
const ORDERS = ['forwards', 'backwards'] as const;

oracleProperty({
  id: 'maintenance-repeated-troubles',
  law: {
    statement:
      'The same trouble at a station is reported once it is on three tasks within the last 14 days, whatever order its runs are read in. Each trouble is reported on its own, with how many runs and tasks it was on, and from when to when. Only the tasks it was on are asked for their names. When Spotlight could not read all the runs, or not even three quarters of them, it reports nothing.',
    authority:
      "USAGE_DETECTOR_RULES: 'evidence: { runs: 3, tasks: 3, mostUnread: 0.25 }'. The findings say 'on 3 tasks in 14 days. The limit is 3 tasks.' The specs of the detectors: 'asks for names only of the tasks a finding or settling would name'. The order of the findings is the code's own. The generated tests it replaces: 'finds nothing on 2 tasks, however often they bounce' and 'counts tasks, not runs, against the threshold'.",
    limits:
      'What makes a failure, a loop or a bounce the same one is not covered, nor what is said of it past the counts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/digest-detection.ts#digestDetection',
    'src/contexts/maintenance/domain/services/usage-detectors/digest-detection.ts#detectionWindowOf',
    'src/contexts/maintenance/domain/services/usage-detectors/digest-detection.ts#countsIn',
    'src/contexts/maintenance/domain/services/usage-detectors/checks-after-hand-over.ts#checksAfterHandOverFindings',
    'src/contexts/maintenance/domain/services/usage-detectors/checks-after-hand-over.ts#recentOf',
    'src/contexts/maintenance/domain/services/usage-detectors/checks-after-hand-over.ts#foundGroups',
    'src/contexts/maintenance/domain/services/usage-detectors/checks-after-hand-over.ts#bySubject',
    'src/contexts/maintenance/domain/services/usage-detectors/checks-after-hand-over.ts#onePerRun',
    'src/contexts/maintenance/domain/services/usage-detectors/checks-after-hand-over.ts#meetsEvidence',
    'src/contexts/maintenance/domain/services/usage-detectors/hand-off-bounce.ts#handOffBounceFindings',
    'src/contexts/maintenance/domain/services/usage-detectors/hand-off-bounce.ts#meetsTheRule',
    'src/contexts/maintenance/domain/services/usage-detectors/hand-off-bounce.ts#pairsOf',
  ],
  histories: DETECTOR_NAMES.flatMap((detector) => {
    const { readings }: Detector = DETECTORS[detector];

    return readings.flatMap((reading) =>
      ORDERS.flatMap((order) =>
        subsets(NAMES).map((names) => ({ detector, reading, order, names })),
      ),
    );
  }),
  label: ({ detector, reading, order, names }) =>
    `${detector}, ${reading} ${order}: ${names.join('; ') || 'never'}`,
  resolve: (history) => history,
  model: ({ detector, reading, names }) => {
    const { asks }: Detector = DETECTORS[detector];
    const asked = (tasks: readonly string[]) =>
      asks && { since: ago(14).toISOString(), tasks: [...tasks].sort() };

    if (reading === 'cut' || reading === 'undigested') {
      return { findings: 'unmeasured', asks: asked([]) };
    }
    if (reading === 'more unread') {
      return { findings: '4 of 13 unread', asks: asked([]) };
    }

    const counted = names
      .filter((each) => HAPPENINGS[each].counts)
      .flatMap((each): readonly Trouble[] => HAPPENINGS[each].troubles);

    const findings = (['one', 'another'] as const).flatMap((which) => {
      const troubles = counted.filter((each) => each.which === which);
      const tasks = new Set(troubles.map((each) => each.task)).size;
      const times = troubles.map((each) => each.at.getTime());

      return tasks < LIMIT
        ? []
        : [
            {
              subject: DETECTORS[detector].subjects[which],
              runs: troubles.length,
              tasks,
              value: tasks,
              limit: LIMIT,
              from: new Date(Math.min(...times)).toISOString(),
              to: new Date(Math.max(...times)).toISOString(),
              afterFix: false,
            },
          ];
    });
    const reported = counted.filter((each) =>
      findings.some(
        ({ subject }) => subject === DETECTORS[detector].subjects[each.which],
      ),
    );

    return {
      findings,
      asks: asked([...new Set(reported.map((each) => each.task))]),
    };
  },
  driver: noting(({ detector, reading, order, names }, observe) => {
    const troubles = names.flatMap(
      (each): readonly Trouble[] => HAPPENINGS[each].troubles,
    );
    const { found, asks }: Detector = DETECTORS[detector];
    const all = {
      troubles: order === 'forwards' ? troubles : [...troubles].reverse(),
      reading,
      now: NOW,
      inside: ago(4),
      outside: ago(15),
      judged: ({ at }: Trouble) => at >= ago(14) && at <= NOW,
    };

    const answer = found(all);

    observe('findings', answer.said);
    observe(
      'the same',
      areTheSame(
        found({ ...all, troubles: [...all.troubles].reverse() }),
        answer,
      ),
    );
    observe('asks', asks && asks(all, null));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'findings',
      'reported on three tasks in 14 days',
      seen(observations, 'findings'),
      expected.findings,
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
      name: 'something else is reported',
      law: 'reported on three tasks in 14 days',
      history: { enumerated: 1 },
      corrupt: saying('findings', ['something else']),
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
