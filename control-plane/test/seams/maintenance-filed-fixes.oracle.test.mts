// What becomes of a pattern filed to a task, whatever order Spotlight hears of the task's pull requests in.
//
//   a merged, b closed; each heard before the task has the other's end  // → fixing since a merged, at the next sweep
//   a merged and reverted; the revert is heard first                    // → waits for the team
//   a merged, corrected, b closed; Spotlight hears of the merge last    // → waits for the team
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { RunConfigsPort } from '@maintenance/application/ports/run-configs.port';
import type { StationRunsPort } from '@maintenance/application/ports/station-runs.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  memberOf,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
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

// When each pull request ended on GitHub, before anything here hears of it: b after a.
const ENDED_AT = {
  a: new Date(FILED_AT.getTime() + HOUR_MS),
  b: new Date(FILED_AT.getTime() + 2 * HOUR_MS),
} as const;
// Longer than the runs of a station may keep the config from before a fix.
const TAKEN_WITHIN_MS = 4 * 24 * HOUR_MS;
const HEARD_FROM = new Date(FILED_AT.getTime() + 20 * 24 * HOUR_MS);

const pullRequestAt = (url: string): PullRequest =>
  url === URLS.a ? 'a' : 'b';

// The task keeps how a pull request ended, and Spotlight follows the pattern through, each on its own time.
const KEPT = { 'the task keeps a': 'a', 'the task keeps b': 'b' } as const;
const HEARD = { 'a is heard': 'a', 'b is heard': 'b' } as const;

// When each correction was made, half an hour after a pull request ended; Spotlight takes it in at any time.
const CORRECTED = {
  'corrected after a': new Date(ENDED_AT.a.getTime() + HOUR_MS / 2),
  'corrected after b': new Date(ENDED_AT.b.getTime() + HOUR_MS / 2),
} as const;

type Kept = keyof typeof KEPT;
type Heard = keyof typeof HEARD;
type Corrected = keyof typeof CORRECTED;
type Extra =
  | 'a is reverted'
  | 'the task is dismissed'
  | 'the task completes'
  | 'a sweep';
type Step = Kept | Heard | Corrected | Extra;

const isKept = (step: Step): step is Kept => step in KEPT;
const isHeard = (step: Step): step is Heard => step in HEARD;
const isCorrected = (step: Step): step is Corrected => step in CORRECTED;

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
        'corrected after a',
        'corrected after b',
      ]).map((all) => ({ ends, known, steps: all })),
    ),
  ),
);

type State = 'filed' | 'fixing' | 'dismissed' | 'surfaced';

interface Place {
  readonly state: State;
  // Since when it is being fixed.
  readonly fixedAt: Date | null;
}

const FILED: Place = { state: 'filed', fixedAt: null };

// Where a pattern goes by what is known of each pull request of its task, when it completed with none at `completedAt`.
const settled = (
  place: Place,
  known: ReadonlyMap<PullRequest, End>,
  completedAt: Date | null,
): Place => {
  const ends = [...known.values()];

  if (place.state !== 'filed' || ends.includes('open')) {
    return place;
  }

  if (ends.length === 0) {
    return completedAt === null
      ? place
      : { state: 'fixing', fixedAt: completedAt };
  }

  const last = (['b', 'a'] as const).find(
    (each) => known.get(each) === 'merged',
  );

  return last
    ? { state: 'fixing', fixedAt: ENDED_AT[last] }
    : { state: 'dismissed', fixedAt: null };
};

// A correction made after the fix sends it back to the team, whichever of the two Spotlight takes in first.
const corrected = (place: Place, corrections: readonly Date[]): Place => {
  const { fixedAt } = place;

  return fixedAt !== null &&
    corrections.some((each) => each.getTime() > fixedAt.getTime())
    ? { state: 'surfaced', fixedAt: null }
    : place;
};

// The station runs every hour, on the config of the last merge before the run. Newest first, as asked.
const configChecksOf = (ends: Ends): StationConfigChecks => {
  const promptAt = (at: Date): string =>
    (['b', 'a'] as const).find(
      (each) =>
        ends[each] === 'merged' && ENDED_AT[each].getTime() <= at.getTime(),
    ) ?? 'as found';

  return new StationConfigChecks(
    partial<LinesPort>({
      line: async () =>
        partial<MaintainedLine>({
          source: { repository: 'acme/infra', path: 'line/main.tf' },
        }),
    }),
    {
      changedIn: async () => [
        { repository: 'acme/infra', path: 'line/prompt.md' },
      ],
    },
    partial<StationRunsPort>({
      between: async (_place, { after, until, count }) =>
        Array.from({ length: count }, (_, at) => ({
          runId: RunId.of(`run_${at}`),
          taskId: TaskId.of(`task_${at}`),
          beganAt: new Date(until.getTime() - (at + 0.5) * HOUR_MS),
        }))
          .filter((each) => each.beganAt.getTime() > after.getTime())
          .map((each) => ({
            ...each,
            fingerprint: promptAt(each.beganAt),
            agentFingerprint: promptAt(each.beganAt),
          })),
    }),
    partial<RunConfigsPort>({
      configsOf: async (fingerprints) =>
        new Map(
          fingerprints.map((each) => [
            each,
            { prompt: each, skills: [], settings: 'as set' },
          ]),
        ),
    }),
    { firstAppliedAt: async () => null },
    partial<LoggerPort>({}),
  );
};

oracleProperty({
  id: 'maintenance-filed-fixes',
  law: {
    statement:
      'A pattern filed to a task stays filed until every pull request the task has ended: then it is being fixed since the last one merged, or dismissed if none did. It is being fixed too once the task completes with no pull request, dismissed with its task, and back with the team once its fix is reverted, even when the revert is heard before the merge, once the task has that pull request. A correction made after the fix sends it back to the team too, even when Spotlight took it in before it followed the fix; one made before leaves it as it is. Whatever is heard early, twice or weeks late, the next sweep leaves no pattern filed whose task’s pull requests all ended, or whose task completed with none. Its slot is free exactly when it is no longer filed, and a fix of the station config that the station took never goes back to the team as not applied.',
    authority:
      "pattern.aggregate.spec.ts: 'follows a fix through only once every pull request of its task ended', 'is dismissed when its filed task is closed without a merge', 'goes back to the team when the revert comes before Spotlight followed the merge, or after the fix resolved', 'counts its fix from the last merge of its task, however late Spotlight follows it', 'opens again on a correction made after its fix merged, though Spotlight followed the merge only later' and 'watches a fix made without a pull request once its task completed, and frees its slot'. follow-through.service.spec.ts: 'follows on its sweep a fix whose every pull request ended while each end was heard too early'. FollowThrough.processDue: 'a missed event waits for the next sweep'.",
    limits:
      'One task and at most two pull requests, none opened again: a pattern dismissed when its last pull request closed stays dismissed if that one is opened again and merged. A revert heard before the task has the pull request is lost. Every merge changes the station config, the station takes it at once, and GitHub always sends the files. GitHub always says when a pull request closed, and the task keeps that same time: a close without one counts from when Spotlight recorded it, and no history has the two times apart. At most one correction comes after a pull request ended.',
  },
  owns: [
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.closed',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.reverted',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.taskCompleted',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.taskDismissed',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.endedFixFollowed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.followed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.missedEndOf',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.merged',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.reopenedWhenCorrected',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.fixReverted',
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
    let place = FILED;
    let completedAt: Date | null = null;
    let now = HEARD_FROM;
    const corrections: Date[] = [];

    if (known) {
      task.set('a', 'open');
    }
    if (ends.b === 'open' || (known && ends.b)) {
      task.set('b', 'open');
    }

    for (const step of steps) {
      now = new Date(now.getTime() + HOUR_MS);

      if (isKept(step)) {
        task.set(KEPT[step], ends[KEPT[step]] ?? 'open');
      } else if (isHeard(step)) {
        const heard = HEARD[step];

        if (task.has(heard)) {
          place = settled(
            place,
            new Map(task).set(heard, ends[heard] ?? 'open'),
            completedAt,
          );
        }
      } else if (isCorrected(step)) {
        corrections.push(CORRECTED[step]);
      } else if (step === 'a is reverted') {
        if (
          task.has('a') &&
          (place.state === 'filed' || place.state === 'fixing')
        ) {
          place = { state: 'surfaced', fixedAt: null };
        }
      } else if (step === 'the task is dismissed') {
        place =
          place.state === 'filed'
            ? { state: 'dismissed', fixedAt: null }
            : place;
      } else if (step === 'the task completes') {
        completedAt = now;

        if (task.size === 0) {
          place = settled(place, task, completedAt);
        }
      } else {
        place = settled(place, task, completedAt);
      }

      place = corrected(place, corrections);
    }

    place = corrected(settled(place, task, completedAt), corrections);

    return {
      state: place.state,
      holdsSlot: place.state === 'filed',
      fixedAt: place.fixedAt?.toISOString() ?? null,
      freed: place.state === 'filed' ? 0 : 1,
    };
  },
  driver: noting(async ({ ends, known, steps }, observe) => {
    let now = HEARD_FROM;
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
        mergedPullRequests: async () =>
          [...task].flatMap(([name, end]) =>
            end === 'merged'
              ? [{ taskId: TASK, url: URLS[name], mergedAt: ENDED_AT[name] }]
              : [],
          ),
        handBackAwaited: async () => null,
      }),
      partial({}),
      configChecksOf(ends),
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

    // The first sweep after the last word is what the law is about; the second checks the config of the fix, once the station had its time to take it.
    for (const [at, step] of [
      ...steps,
      'a sweep' as const,
      'a sweep' as const,
    ].entries()) {
      now = new Date(
        now.getTime() + (at > steps.length ? TAKEN_WITHIN_MS : HOUR_MS),
      );

      if (isKept(step)) {
        task.set(KEPT[step], ends[KEPT[step]] ?? 'open');
      } else if (isHeard(step)) {
        await following.closed({
          workspaceId: WORKSPACE,
          pullRequest: URLS[HEARD[step]],
          merged: ends[HEARD[step]] === 'merged',
          closedAt: ENDED_AT[HEARD[step]],
          recordedAt: now,
        });
      } else if (isCorrected(step)) {
        pattern = pattern.joined(
          memberOf(`later_${at}`, 'task_9', CORRECTED[step]),
          true,
        );
        freed += pattern
          .pullEvents()
          .filter((each) => each.kind === 'pattern.slot-freed').length;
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
      fixedAt: pattern.fixingSince?.toISOString() ?? null,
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
      corrupt: saying('pattern', {
        state: 'filed',
        holdsSlot: true,
        fixedAt: null,
        freed: 0,
      }),
    },
  ],
});
