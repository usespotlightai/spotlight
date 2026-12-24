// Whether the runs of a station keep reading the same things before their first change.
//
//   18 of the last 30 runs read routes.ts first, on three tasks  // → found, in 60% of 30 runs
//   17 of them                                                   // → not found
import {
  type EarlyRead,
  earlyReadKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { rediscoveryFindings } from '@maintenance/domain/services/usage-detectors/rediscovery';
import type { RunEarlyReads } from '@maintenance/domain/value-objects/early-reads-run';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const MINUTE_MS = 60_000;
const DAYS_14_MS = 14 * 24 * 60 * MINUTE_MS;

const READS = {
  routes: { kind: 'read', tool: 'Read', target: 'repo/src/routes.ts' },
  grep: { kind: 'search', tool: 'Grep', target: 'createRoute' },
} as const satisfies Record<string, Omit<EarlyRead, 'calls' | 'firstStep'>>;

type Read = keyof typeof READS;

interface Run {
  readonly msAgo: number;
  readonly task: string;
  readonly reads: readonly Read[];
  // Unread: Spotlight could not read it. Idle: it changed nothing.
  readonly state: 'changing' | 'unread' | 'idle';
}

const RECENT = [9, 10, 20, 29, 30, 31] as const;
const SHARES = ['just under 60%', '60%', 'all'] as const;
const TASKS = [2, 3] as const;
// Fifteen more runs that read the routes: earlier ones, or ones just past 14 days and one exactly 14 days ago.
const EARLIER = ['none', 'this week', 'over 14 days ago'] as const;
const GREPS = [false, true] as const;
const OTHERS = [false, true] as const;

interface History {
  readonly recent: (typeof RECENT)[number];
  readonly share: (typeof SHARES)[number];
  readonly tasks: (typeof TASKS)[number];
  readonly earlier: (typeof EARLIER)[number];
  readonly grep: boolean;
  readonly others: boolean;
}

const READING = {
  'just under 60%': (runs: number) => Math.ceil((runs * 6) / 10) - 1,
  '60%': (runs: number) => Math.ceil((runs * 6) / 10),
  all: (runs: number) => runs,
} as const;

const runsOf = (history: History): readonly Run[] => {
  const reading = READING[history.share](history.recent);

  return [
    // The newest first. The runs that read the routes are on as many tasks as it says, the rest on another.
    ...Array.from({ length: history.recent }, (_, index): Run => {
      const routes = index < reading;

      return {
        msAgo: index * 10 * MINUTE_MS,
        task: routes ? `task_${index % history.tasks}` : 'task_other',
        reads: [
          ...(routes ? (['routes'] as const) : []),
          ...(history.grep ? (['grep'] as const) : []),
        ],
        state: 'changing',
      };
    }),
    ...Array.from(
      { length: history.earlier === 'none' ? 0 : 15 },
      (_, index): Run => ({
        msAgo:
          history.earlier === 'this week'
            ? (1_000 + index) * MINUTE_MS
            : DAYS_14_MS + index,
        task: 'task_earlier',
        reads: ['routes'],
        state: 'changing',
      }),
    ),
    // Dated just after now.
    ...Array.from({ length: history.others ? 5 : 0 }, (_, index): Run => ({
      msAgo: -1 - index,
      task: `task_later_${index}`,
      reads: ['routes'],
      state: 'changing',
    })),
    ...(history.others
      ? (['unread', 'idle'] as const).flatMap((state) =>
          Array.from({ length: 5 }, (_, index): Run => ({
            msAgo: (index * 10 + 5) * MINUTE_MS,
            task: 'task_unlike',
            reads: ['routes'],
            state,
          })),
        )
      : []),
  ];
};

const keyOf = (name: Read): string => earlyReadKeyOf(READS[name]);

oracleProperty({
  id: 'maintenance-rediscovery',
  law: {
    statement:
      'Of the last 30 runs in 14 days that changed something, a read before the first change is reported when at least 60% of them made it, on three tasks or more, and there are at least 10 of them. The most repeated comes first, with its share. Runs that Spotlight could not read, or that changed nothing, do not count, and the order the runs come in does not matter.',
    authority:
      "rediscovery.spec.ts: 'judges only the last 30 runs in the last 14 days', 'leaves out runs it could not read' and 'leaves out the runs that change nothing'. The finding says 'The limit is 60% of the runs on 3 tasks.' The generated test it replaces: 'finds a pattern exactly when one read is in 60% or more of a window of 10 or more runs, and the runs with that read are on 3 or more tasks, whatever the order of the runs'.",
    limits:
      'Two reads at most. What the finding says of calls and cost stays in rediscovery.spec.ts, and so does judging it after a memory.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-detectors/rediscovery.ts#rediscoveryFindings',
    'src/contexts/maintenance/domain/services/usage-detectors/rediscovery.ts#foundIn',
    'src/contexts/maintenance/domain/services/usage-detectors/rediscovery.ts#repeatedReadsOf',
    'src/contexts/maintenance/domain/services/usage-detectors/rediscovery.ts#meetsEvidence',
    'src/contexts/maintenance/domain/services/usage-detectors/rediscovery.ts#changing',
    'src/contexts/maintenance/domain/services/usage-detectors/rediscovery.ts#percentOf',
  ],
  histories: RECENT.flatMap((recent) =>
    SHARES.flatMap((share) =>
      TASKS.flatMap((tasks) =>
        EARLIER.flatMap((earlier) =>
          GREPS.flatMap((grep) =>
            OTHERS.map((others): History => ({
              recent,
              share,
              tasks,
              earlier,
              grep,
              others,
            })),
          ),
        ),
      ),
    ),
  ),
  label: ({ recent, share, tasks, earlier, grep, others }) =>
    `${share} of ${recent} runs read the routes on ${tasks} tasks${grep ? ', all search' : ''}; earlier runs: ${earlier}${others ? '; with unread, idle and later runs' : ''}`,
  resolve: (history) => history,
  model: (history) => {
    const judged = runsOf(history)
      .filter(
        (each) =>
          each.state === 'changing' &&
          each.msAgo >= 0 &&
          each.msAgo <= DAYS_14_MS,
      )
      .slice(0, 30);
    const repeated = (['routes', 'grep'] as const)
      .map((name) => {
        const made = judged.filter((each) => each.reads.includes(name));

        return {
          name,
          runs: made.length,
          tasks: new Set(made.map((each) => each.task)).size,
        };
      })
      .filter((each) => each.runs * 10 >= judged.length * 6 && each.tasks >= 3);
    // As many runs: by what they read, and a file comes before a search.
    const found = [...repeated].sort((a, b) => b.runs - a.runs);

    const first = firstOf(found);

    return judged.length < 10 || first === undefined
      ? []
      : [
          {
            reads: found.map((each) => keyOf(each.name)),
            share: Math.round((first.runs * 100) / judged.length),
            limit: 60,
            runs: judged.length,
            tasks: new Set(judged.map((each) => each.task)).size,
          },
        ];
  },
  driver: noting((history, observe) => {
    const runs = runsOf(history).map((each, index): RunEarlyReads => ({
      runId: RunId.of(`run_${index}`),
      taskId: TaskId.of(each.task),
      beganAt: new Date(NOW.getTime() - each.msAgo),
      early:
        each.state === 'unread'
          ? null
          : {
              reads: each.reads.map((name) => ({
                ...READS[name],
                calls: 1,
                firstStep: 1,
              })),
              calls: 2,
              cost: null,
              changed: each.state === 'changing',
              droppedReads: 0,
            },
    }));
    const found = [runs, [...runs].reverse()].map((each) => {
      const findings = rediscoveryFindings({
        station: { id: StationId.of('station_build'), name: 'Implementation' },
        read: { kind: 'read', runs: each },
        now: NOW,
      });

      return findings.kind === 'measured'
        ? findings.findings.map((finding) => ({
            reads: finding.targets,
            share: finding.measure.value,
            limit: finding.measure.threshold,
            runs: finding.runs,
            tasks: finding.tasks,
          }))
        : findings.kind;
    });

    observe('newest first', found[0]);
    observe('oldest first', found[1]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'newest first',
      'read first by 60% of the runs, on three tasks',
      seen(observations, 'newest first'),
      expected,
    ) ??
    differs(
      'oldest first',
      'the same in any order',
      seen(observations, 'oldest first'),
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
      name: 'something else is found',
      law: 'read first by 60% of the runs, on three tasks',
      history: { enumerated: 1 },
      corrupt: saying('newest first', ['something else']),
    },
    {
      name: 'the order matters',
      law: 'the same in any order',
      history: { enumerated: 1 },
      corrupt: saying('oldest first', ['something else']),
    },
  ],
});
