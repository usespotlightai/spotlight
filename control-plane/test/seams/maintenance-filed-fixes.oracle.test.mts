// What becomes of a pattern filed to a task, whatever order Spotlight hears of the task's pull requests in.
//
//   a merged, b closed; each heard before the task has the other's end  // → fixing, at the next sweep
//   a merged and reverted; the revert is heard first                    // → waits for the team
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const FILED_AT = new Date('2026-11-01T10:00:00.000Z');
const HOUR_MS = 60 * 60_000;
const TASK = TaskId.of('fix_pattern_1');
const WORKSPACE = WorkspaceId.of('ws_1');

type PullRequest = 'a' | 'b';
type End = 'merged' | 'closed' | 'open';
type Ends = Readonly<Partial<Record<PullRequest, End>>>;

const URLS = {
  a: 'https://github.com/acme/api/pull/1',
  b: 'https://github.com/acme/api/pull/2',
} as const;
const pullRequestAt = (url: string): PullRequest =>
  url === URLS.a ? 'a' : 'b';

// The task keeps how a pull request ended, and Spotlight follows the pattern through, each on its own time.
const KEPT = { 'the task keeps a': 'a', 'the task keeps b': 'b' } as const;
const HEARD = { 'a is heard': 'a', 'b is heard': 'b' } as const;

type Kept = keyof typeof KEPT;
type Heard = keyof typeof HEARD;
type Extra =
  | 'a is reverted'
  | 'the task is dismissed'
  | 'the task completes'
  | 'a sweep';
type Step = Kept | Heard | Extra;

const isKept = (step: Step): step is Kept => step in KEPT;
const isHeard = (step: Step): step is Heard => step in HEARD;

interface History {
  readonly ends: Ends;
  // Whether the task has its pull requests from the start, or only once it keeps how they ended.
  readonly known: boolean;
  readonly steps: readonly Step[];
}

const ENDS: readonly Ends[] = (['merged', 'closed'] as const).flatMap(
  (a): readonly Ends[] => [
    { a },
    { a, b: 'open' },
    { a, b: 'merged' },
    { a, b: 'closed' },
  ],
);

const deliveriesOf = (ends: Ends): readonly (readonly Step[])[] => {
  const all: readonly Step[] =
    ends.b === 'merged' || ends.b === 'closed'
      ? ['the task keeps a', 'the task keeps b', 'a is heard', 'b is heard']
      : ['the task keeps a', 'a is heard'];

  return orders(all).filter((each) => each.length === all.length);
};

const withOneMore = (
  steps: readonly Step[],
  more: readonly Step[],
): readonly (readonly Step[])[] => [
  steps,
  ...more.flatMap((each) =>
    Array.from({ length: steps.length + 1 }, (_, at) => [
      ...steps.slice(0, at),
      each,
      ...steps.slice(at),
    ]),
  ),
];

const HISTORIES: readonly History[] = ENDS.flatMap((ends) =>
  [true, false].flatMap((known) =>
    deliveriesOf(ends).flatMap((steps) =>
      withOneMore(steps, [
        ...(ends.a === 'merged' ? (['a is reverted'] as const) : []),
        'the task is dismissed',
        'the task completes',
        'a sweep',
        'a is heard',
      ]).map((all) => ({ ends, known, steps: all })),
    ),
  ),
);

type State = 'filed' | 'fixing' | 'dismissed' | 'surfaced';

// Where a pattern goes by what is known of each pull request of its task.
const settled = (
  state: State,
  known: ReadonlyMap<PullRequest, End>,
  completed: boolean,
): State => {
  const ends = [...known.values()];

  if (state !== 'filed' || ends.includes('open')) {
    return state;
  }

  if (ends.length > 0) {
    return ends.includes('merged') ? 'fixing' : 'dismissed';
  }

  return completed ? 'fixing' : state;
};

oracleProperty({
  id: 'maintenance-filed-fixes',
  law: {
    statement:
      'A pattern filed to a task stays filed until every pull request the task has ended: then it is being fixed if one merged, and dismissed if none did. It is being fixed too once the task completes with no pull request, dismissed with its task, and back with the team once its fix is reverted, even when the revert is heard first. Whatever is heard early, twice or late, the next sweep leaves no pattern filed whose task has ended, and its slot is free exactly when it is no longer filed.',
    authority:
      "pattern.aggregate.spec.ts: 'follows a fix through only once every pull request of its task ended', 'is dismissed when its filed task is closed without a merge', 'goes back to the team when the revert comes before Spotlight followed the merge, or after the fix resolved' and 'watches a fix made without a pull request once its task completed, and frees its slot'. follow-through.service.spec.ts: 'follows on its sweep a fix whose every pull request ended while each end was heard too early'. FollowThrough.processDue: 'a missed event waits for the next sweep'.",
    limits:
      'One task and at most two pull requests, none opened again: a pattern dismissed when its last pull request closed stays dismissed if that one is opened again and merged. No fix changes the station config here.',
  },
  owns: [
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.closed',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.reverted',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.taskCompleted',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.taskDismissed',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.endedFixFollowed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.followed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.taskCompleted',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.abandoned',
  ],
  histories: HISTORIES,
  label: ({ ends, known, steps }) =>
    `a ${ends.a}${ends.b ? `, b ${ends.b}` : ''}${known ? '' : ', unknown to the task at first'}: ${steps.join('; ')}`,
  resolve: (history: History) => history,
  model: ({ ends, known, steps }) => {
    // What the task says of each pull request it has.
    const task = new Map<PullRequest, End>();
    let state: State = 'filed';
    let completed = false;

    if (known) {
      task.set('a', 'open');
    }
    if (ends.b === 'open' || (known && ends.b)) {
      task.set('b', 'open');
    }

    for (const step of steps) {
      if (isKept(step)) {
        task.set(KEPT[step], ends[KEPT[step]] ?? 'open');
      } else if (isHeard(step)) {
        const heard = HEARD[step];

        if (task.has(heard)) {
          state = settled(
            state,
            new Map(task).set(heard, ends[heard] ?? 'open'),
            completed,
          );
        }
      } else if (step === 'a is reverted') {
        if (task.has('a') && (state === 'filed' || state === 'fixing')) {
          state = 'surfaced';
        }
      } else if (step === 'the task is dismissed') {
        state = state === 'filed' ? 'dismissed' : state;
      } else if (step === 'the task completes') {
        completed = true;

        if (task.size === 0) {
          state = settled(state, task, completed);
        }
      } else {
        state = settled(state, task, completed);
      }
    }

    state = settled(state, task, completed);

    return {
      state,
      holdsSlot: state === 'filed',
      freed: state === 'filed' ? 0 : 1,
    };
  },
  driver: noting(async ({ ends, known, steps }, observe) => {
    let now = FILED_AT;
    let pattern: Pattern = aFiledPattern('pattern_1', FILED_AT);
    let freed = 0;
    let completed = false;
    const task = new Map<PullRequest, End>();

    pattern.pullEvents();

    if (known) {
      task.set('a', 'open');
    }
    if (ends.b === 'open' || (known && ends.b)) {
      task.set('b', 'open');
    }

    const pullRequests = () =>
      [...task].map(([name, end]) => ({
        url: URLS[name],
        merged: end === 'merged',
        closed: end !== 'open',
      }));
    const filedTo = (taskId: TaskId) =>
      pattern.fixedIn?.equals(taskId) ? [pattern] : [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => (pattern.state === 'fixing' ? [pattern] : []),
        filedToTasks: async () => (pattern.state === 'filed' ? [pattern] : []),
        fixedIn: async (taskId) => filedTo(taskId)[0] ?? null,
        allFixedIn: async (taskId) => filedTo(taskId),
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        afterEndedSearches: async () => [],
        awaitingChangeVerdict: async () => [],
        save: async (saved) => {
          pattern = saved;
          freed += saved
            .pullEvents()
            .filter((each) => each.kind === 'pattern.slot-freed').length;
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({ decided: async () => {} }),
      partial<WorkPort>({
        taskWithPullRequest: async (_workspace, url) =>
          task.has(pullRequestAt(url)) ? TASK : null,
        task: async () => ({
          id: TASK,
          workspaceId: pattern.workspaceId,
          teamId: pattern.teamId,
          lineId: pattern.lineId,
          title: 'Fix the null checks',
          pullRequests: pullRequests(),
        }),
        completedTask: async () =>
          completed
            ? {
                openedAt: FILED_AT,
                completedAt: now,
                pullRequests: pullRequests(),
              }
            : null,
        handBackAwaited: async () => null,
      }),
      partial({}),
      partial<StationConfigChecks>({
        configFilesOf: async () => [],
        appliedBetween: async () => null,
      }),
      partial<LinesPort>({ all: async () => [] }),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      { now: () => now, sleep: async () => {} },
      { inTransaction: (work) => work() },
      partial<LoggerPort>({
        warn: (context) => {
          throw new Error(JSON.stringify(context));
        },
      }),
    );

    // The last sweep is what the law is about.
    for (const step of [...steps, 'a sweep' as const]) {
      now = new Date(now.getTime() + HOUR_MS);

      if (isKept(step)) {
        task.set(KEPT[step], ends[KEPT[step]] ?? 'open');
      } else if (isHeard(step)) {
        await following.closed({
          workspaceId: WORKSPACE,
          pullRequest: URLS[HEARD[step]],
          merged: ends[HEARD[step]] === 'merged',
          recordedAt: now,
        });
      } else if (step === 'a is reverted') {
        await following.reverted({
          workspaceId: WORKSPACE,
          pullRequest: URLS.a,
          revertedBy: 'https://github.com/acme/api/pull/9',
          reason: null,
        });
      } else if (step === 'the task is dismissed') {
        await following.taskDismissed(TASK);
      } else if (step === 'the task completes') {
        completed = true;
        await following.taskCompleted(TASK);
      } else {
        await following.processDue();
      }
    }

    observe('pattern', {
      state: pattern.state,
      holdsSlot: pattern.holdsSlot,
      freed,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pattern',
      'where its task is',
      seen(observations, 'pattern'),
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
      name: 'it is still filed',
      law: 'where its task is',
      history: { enumerated: 0 },
      corrupt: saying('pattern', { state: 'filed', holdsSlot: true, freed: 0 }),
    },
  ],
});
