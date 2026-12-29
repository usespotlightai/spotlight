// What becomes of a pattern filed to a task, whatever order Spotlight hears of the task's pull requests in.
//
//   a merged, b closed; each heard before the task has the other's end  // → fixing since a merged, at the next sweep
//   a closed, opened again and merged                                   // → dismissed, then fixing since it merged
//   a merged and reverted; the revert is heard first                    // → waits for the team
//   a merged, corrected, b closed; Spotlight hears of the merge last    // → waits for the team
//   a person refuses one tool call of the task; a merged                // → filed until then, then fixing since a merged
import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
import type { RunConfigsPort } from '@maintenance/application/ports/run-configs.port';
import type { StationRunsPort } from '@maintenance/application/ports/station-runs.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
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
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { maintenanceSubscribers } from '@maintenance/presentation/events/maintenance.subscribers';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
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

// When each pull request ended on GitHub, before anything here hears of it: b after a, and a after both when it merged only once opened again.
const ENDED_AT = {
  a: new Date(FILED_AT.getTime() + HOUR_MS),
  b: new Date(FILED_AT.getTime() + 2 * HOUR_MS),
  'a again': new Date(FILED_AT.getTime() + 3 * HOUR_MS),
} as const;
// When a person reverted a: after every pull request ended, so that no other one lands the fix again. maintenance-relanded-fixes is about those that do.
const REVERTED_AT = new Date(FILED_AT.getTime() + 4 * HOUR_MS);
// Longer than the runs of a station may keep the config from before a fix.
const TAKEN_WITHIN_MS = 4 * 24 * HOUR_MS;
const HEARD_FROM = new Date(FILED_AT.getTime() + 20 * 24 * HOUR_MS);

const pullRequestAt = (url: string): PullRequest =>
  url === URLS.a ? 'a' : 'b';

// The task keeps how a pull request ended, and Spotlight follows the pattern through, each on its own time.
const KEPT = { 'the task keeps a': 'a', 'the task keeps b': 'b' } as const;
const HEARD = { 'a is heard': 'a', 'b is heard': 'b' } as const;

// The pull request a closed, was opened again and merged.
const AGAIN = {
  'the task keeps a open again': 'open',
  'the task keeps a merged after all': 'merged',
} as const;

// When each correction was made, half an hour after a pull request ended; Spotlight takes it in at any time.
const CORRECTED = {
  'corrected after a': new Date(ENDED_AT.a.getTime() + HOUR_MS / 2),
  'corrected after b': new Date(ENDED_AT.b.getTime() + HOUR_MS / 2),
  'corrected after a again': new Date(
    ENDED_AT['a again'].getTime() + HOUR_MS / 2,
  ),
} as const;

type Kept = keyof typeof KEPT;
type Heard = keyof typeof HEARD;
type Again = keyof typeof AGAIN;
type Corrected = keyof typeof CORRECTED;
type Extra =
  | 'a is reverted'
  | 'the task is deleted'
  | 'a tool call is refused'
  | 'the task completes'
  | 'a person dismisses it'
  | 'a sweep';
type Step =
  | Kept
  | Heard
  | Again
  | Corrected
  | 'a is heard merged after all'
  | Extra;

const isKept = (step: Step): step is Kept => step in KEPT;
const isHeard = (step: Step): step is Heard => step in HEARD;
const isAgain = (step: Step): step is Again => step in AGAIN;
const isCorrected = (step: Step): step is Corrected => step in CORRECTED;

interface History {
  readonly ends: Ends;
  // Whether the task has its pull requests from the start, or only once it keeps how they ended.
  readonly known: boolean;
  // Whether a, once closed, is opened again and merges.
  readonly again: boolean;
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

// The task keeps what became of one pull request in the order it happened; everything else comes in any order.
const KEPT_IN_ORDER = [
  'the task keeps a',
  'the task keeps a open again',
  'the task keeps a merged after all',
] as const satisfies readonly Step[];

const deliveriesOf = (
  ends: Ends,
  again: boolean,
): readonly (readonly Step[])[] => {
  const all: readonly Step[] = [
    ...(ends.b === 'merged' || ends.b === 'closed'
      ? (['the task keeps b', 'b is heard'] as const)
      : []),
    ...(again
      ? ([...KEPT_IN_ORDER, 'a is heard merged after all'] as const)
      : (['the task keeps a'] as const)),
    'a is heard',
  ];

  return orders(all).filter((each) => {
    const kept = KEPT_IN_ORDER.map((one) => each.indexOf(one));

    return (
      each.length === all.length &&
      (!again ||
        kept.every((at, one) => one === 0 || at > (kept[one - 1] ?? 0)))
    );
  });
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
  (ends.a === 'closed' ? [false, true] : [false]).flatMap((again) =>
    [true, false].flatMap((known) =>
      deliveriesOf(ends, again).flatMap((steps) =>
        // Two pull requests, one of them opened again, already come in every order.
        (again && ends.b && ends.b !== 'open'
          ? [steps]
          : withOneMore(steps, [
              ...(ends.a === 'merged' || again
                ? (['a is reverted'] as const)
                : []),
              'the task is deleted',
              'a tool call is refused',
              'a person dismisses it',
              'the task completes',
              'a sweep',
              'a is heard',
              'corrected after a',
              'corrected after b',
              'corrected after a again',
            ])
        ).map((all) => ({ ends, known, again, steps: all })),
      ),
    ),
  ),
);

type State = 'filed' | 'fixing' | 'dismissed' | 'surfaced';

interface Place {
  readonly state: State;
  // Since when it is being fixed.
  readonly fixedAt: Date | null;
  // Spotlight dismissed it as every pull request closed: one of them can still merge.
  readonly closedUnmerged: boolean;
}

const at = (state: State, fixedAt: Date | null = null): Place => ({
  state,
  fixedAt,
  closedUnmerged: false,
});

const FILED = at('filed');

// The merges there can be, the last first.
const mergesOf = ({
  ends,
  again,
}: History): readonly { name: PullRequest; mergedAt: Date }[] => [
  ...(again ? [{ name: 'a' as const, mergedAt: ENDED_AT['a again'] }] : []),
  ...(['b', 'a'] as const)
    .filter((each) => ends[each] === 'merged')
    .map((each) => ({ name: each, mergedAt: ENDED_AT[each] })),
];

// Where a pattern goes by what is known of each pull request of its task, when it completed with none at `completedAt`.
const settled = (
  history: History,
  place: Place,
  known: ReadonlyMap<PullRequest, End>,
  completedAt: Date | null,
): Place => {
  const ends = [...known.values()];

  if (
    (place.state !== 'filed' && !place.closedUnmerged) ||
    ends.includes('open')
  ) {
    return place;
  }

  if (ends.length === 0) {
    return completedAt === null ? place : at('fixing', completedAt);
  }

  const last = mergesOf(history).find(
    (each) => known.get(each.name) === 'merged',
  );

  return last
    ? at('fixing', last.mergedAt)
    : { ...at('dismissed'), closedUnmerged: true };
};

// A correction made after the fix sends it back to the team, whichever of the two Spotlight takes in first.
const corrected = (place: Place, corrections: readonly Date[]): Place => {
  const { fixedAt } = place;

  return fixedAt !== null &&
    corrections.some((each) => each.getTime() > fixedAt.getTime())
    ? at('surfaced')
    : place;
};

// The station runs every hour, on the config of the last merge before the run. Newest first, as asked.
const configChecksOf = (history: History): StationConfigChecks => {
  const promptAt = (beganAt: Date): string =>
    mergesOf(history).find(
      (each) => each.mergedAt.getTime() <= beganAt.getTime(),
    )?.name ?? 'as found';

  return new StationConfigChecks(
    partial<LinesPort>({
      line: async () =>
        partial<MaintainedLine>({
          source: { repository: 'acme/infra', path: 'line/main.tf' },
        }),
    }),
    {
      changedIn: async () => ({
        files: [{ repository: 'acme/infra', path: 'line/prompt.md' }],
        complete: true,
      }),
    },
    partial<StationRunsPort>({
      between: async (_place, { after, until, count }) =>
        Array.from({ length: count }, (_, back) => ({
          runId: RunId.of(`run_${back}`),
          taskId: TaskId.of(`task_${back}`),
          beganAt: new Date(until.getTime() - (back + 0.5) * HOUR_MS),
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

// As Work tells that a person refused a tool call of the task's agent.
const refused = (now: Date): TaskActedOnIntegrationEvent =>
  partial<TaskActedOnIntegrationEvent>({
    kind: TASK_ACTED_ON,
    taskId: TASK.value,
    workspaceId: WORKSPACE.value,
    action: 'dismissed',
    by: 'user_1',
    at: now.toISOString(),
    tool: 'git push',
  });

const freedBy = (pattern: Pattern): number =>
  pattern.pullEvents().filter((each) => each.kind === 'pattern.slot-freed')
    .length;

oracleProperty({
  id: 'maintenance-filed-fixes',
  law: {
    statement:
      'A pattern filed to a task stays filed until every pull request the task has ended: then it is being fixed since the last one merged, or dismissed if none did. When Spotlight dismissed it so and a pull request of the task merges after all, opened again or as a second one, it is being fixed since then; opened again alone changes nothing, and a dismissal by a person or with its deleted task stands, even when the task is deleted only after its pull requests closed. It is being fixed too once the task completes with no pull request, and dismissed once the task is deleted. A person who refuses one tool call of the task decides nothing about the pattern: the run goes on, so the pattern stays where it is and keeps its slot. A revert of its fix sends it back to the team, even when it is heard before the merge, once the task has that pull request, also when Spotlight dismissed the pattern meanwhile because every pull request had closed, but not when a person dismissed it or its task was deleted. A correction made after the fix sends it back to the team too, even when Spotlight took it in before it followed the fix; one made before leaves it as it is. Whatever is heard early, twice or weeks late, the next sweep leaves no pattern filed once every pull request of its task ended, or once its task completed with none. Nor does it leave a pattern dismissed when its pull requests had all closed and one of them merged after all, unless a person dismissed it or its task was deleted. Its slot is free exactly when it is no longer filed, and a fix of the station config that the station took never goes back to the team as not applied.',
    authority:
      "pattern.aggregate.spec.ts: 'follows a fix through only once every pull request of its task ended', 'is dismissed when its filed task is deleted', 'is fixed after all when a pull request of its task merges once all had closed', 'goes back to the team when the revert comes before Spotlight followed the merge, or after the fix resolved', 'counts its fix from the last merge of its task, however late Spotlight follows it', 'opens again on a correction made after its fix merged, though Spotlight followed the merge only later' and 'watches a fix made without a pull request once its task completed, and frees its slot'. follow-through.service.spec.ts: 'follows on its sweep a fix whose every pull request ended while each end was heard too early'. maintenance.subscribers.spec.ts: 'moves no pattern when a person refuses a tool call of its task'. FollowThrough.processDue: 'a missed event waits for the next sweep'.",
    limits:
      'One task and at most two pull requests, only one opened again, once. The pattern does not come back while it is dismissed. The sweep looks only at dismissals that have not ended, and no history lasts that long. Every revert comes after every merge: maintenance-relanded-fixes is about a fix that lands again. A revert heard before the task has the pull request is lost. Every merge changes the station config, the station takes it at once, and GitHub always sends the files. GitHub always says when a pull request closed, and the task keeps that same time: a close without one counts from when Spotlight recorded it, and no history has the two times apart. At most one correction comes after a pull request ended.',
  },
  owns: [
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.closed',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.reverted',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.taskCompleted',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.endedFixFollowed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.followed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.missedEndOf',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.merged',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.reopenedWhenCorrected',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.fixReverted',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.closedUnmerged',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.keptTaskLeft',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.taskCompleted',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.abandoned',
  ],
  histories: HISTORIES,
  label: ({ ends, known, again, steps }) =>
    `a ${ends.a}${again ? ' and merged after all' : ''}${ends.b ? `, b ${ends.b}` : ''}${known ? '' : ', unknown to the task at first'}: ${steps.join('; ')}`,
  resolve: (history: History) => history,
  model: (history) => {
    const { ends, known, steps } = history;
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
            history,
            place,
            new Map(task).set(heard, ends[heard] ?? 'open'),
            completedAt,
          );
        }
      } else if (isAgain(step)) {
        task.set('a', AGAIN[step]);
      } else if (step === 'a is heard merged after all') {
        if (task.has('a')) {
          place = settled(
            history,
            place,
            new Map(task).set('a', 'merged'),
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
          place = at('surfaced');
        } else if (task.has('a') && place.closedUnmerged) {
          place = at('surfaced');
        }
      } else if (step === 'the task is deleted') {
        place =
          place.state === 'filed' || place.closedUnmerged
            ? at('dismissed')
            : place;
      } else if (step === 'a tool call is refused') {
        // The run goes on, so the pattern stays where it is.
      } else if (step === 'a person dismisses it') {
        place = place.state === 'filed' ? at('dismissed') : place;
      } else if (step === 'the task completes') {
        completedAt = now;

        if (task.size === 0) {
          place = settled(history, place, task, completedAt);
        }
      } else {
        place = settled(history, place, task, completedAt);
      }

      place = corrected(place, corrections);
    }

    place = corrected(settled(history, place, task, completedAt), corrections);

    return {
      state: place.state,
      holdsSlot: place.state === 'filed',
      fixedAt: place.fixedAt?.toISOString() ?? null,
      freed: place.state === 'filed' ? 0 : 1,
    };
  },
  driver: noting(async (history, observe) => {
    const { ends, known, steps } = history;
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
    const patterns = partial<PatternRepository>({
      withTask: async () => [],
      fixing: async () => (pattern.state === 'fixing' ? [pattern] : []),
      filedToTasks: async () => (pattern.state === 'filed' ? [pattern] : []),
      fixedIn: async (taskId) => filedTo(taskId)[0] ?? null,
      // One thing happens at a time here, so there is nobody to wait for.
      lock: async () => {},
      allFixedIn: async (taskId) => filedTo(taskId),
      revertedIn: async () => [],
      fixedInRevertedTasks: async () => [],
      waitingAfterReverts: async () => [],
      cameBackAfter: async (taskId) =>
        pattern.cameBackAfter?.equals(taskId) ? [pattern] : [],
      allClosedIn: async (taskId) =>
        pattern.closedTask?.equals(taskId) ? [pattern] : [],
      closedInTasks: async () => (pattern.closedTask === null ? [] : [pattern]),
      followingSearches: async () => [],
      resolvedBySearch: async () => [],
      afterEndedSearches: async () => [],
      awaitingChangeVerdict: async () => [],
      save: async (saved) => {
        pattern = saved;
        freed += freedBy(saved);
      },
    });
    const following = new FollowThrough(
      patterns,
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({
        decided: async () => {},
      }),
      partial<WorkPort>({
        taskWithPullRequest: async (_workspace, url) =>
          task.has(pullRequestAt(url)) ? TASK : null,
        task: async () => ({
          id: TASK,
          workspaceId: pattern.workspaceId,
          teamId: pattern.teamId,
          lineId: pattern.lineId,
          title: 'Fix the null checks',
          finishedAt: null,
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
              ? mergesOf(history)
                  .filter((each) => each.name === name)
                  .map(({ mergedAt }) => ({
                    taskId: TASK,
                    url: URLS[name],
                    mergedAt,
                  }))
              : [],
          ),
        handBackAwaited: async () => null,
      }),
      partial({}),
      configChecksOf(history),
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
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({
        mergedAt: async () =>
          new Map([['https://github.com/acme/api/pull/9', REVERTED_AT]]),
      }),
    );

    const erasing = new EraseMaintenance(
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<CorrectionsWithoutRunPort>({ remove: async () => {} }),
      patterns,
      partial<TaskGroupingRepository>({ ofTaskLocked: async () => null }),
      partial({}),
      partial({}),
      partial<RunDigestRepository>({ ofTask: async () => [] }),
      partial({}),
      { now: () => now, sleep: async () => {} },
      { inTransaction: (work) => work() },
    );
    // Everything of Maintenance that hears of what a person did on a task.
    const refusalHeardBy = maintenanceSubscribers(
      partial<RecordCorrections>({ actedOn: async () => {} }),
      partial({}),
      following,
      partial({}),
      erasing,
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
    ).filter((each) => each.kinds.includes(TASK_ACTED_ON));

    // The first sweep after the last word is what the law is about; the second checks the config of the fix, once the station had its time to take it.
    for (const [nth, step] of [
      ...steps,
      'a sweep' as const,
      'a sweep' as const,
    ].entries()) {
      now = new Date(
        now.getTime() + (nth > steps.length ? TAKEN_WITHIN_MS : HOUR_MS),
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
      } else if (isAgain(step)) {
        task.set('a', AGAIN[step]);
      } else if (step === 'a is heard merged after all') {
        await following.closed({
          workspaceId: WORKSPACE,
          pullRequest: URLS.a,
          merged: true,
          closedAt: ENDED_AT['a again'],
          recordedAt: now,
        });
      } else if (step === 'a person dismisses it') {
        if (pattern.state === 'filed') {
          pattern = pattern.dismissed(UserId.of('user_1'), now);
          freed += freedBy(pattern);
        }
      } else if (isCorrected(step)) {
        pattern = pattern.joined(
          memberOf(`later_${nth}`, 'task_9', CORRECTED[step]),
          true,
        );
        freed += freedBy(pattern);
      } else if (step === 'a is reverted') {
        await following.reverted({
          workspaceId: WORKSPACE,
          pullRequest: URLS.a,
          revertedBy: 'https://github.com/acme/api/pull/9',
          reason: null,
          recordedAt: now,
        });
      } else if (step === 'the task is deleted') {
        await erasing.taskDeleted(TASK);
      } else if (step === 'a tool call is refused') {
        for (const each of refusalHeardBy) {
          await each.handle(refused(now), anOutboxRecord());
        }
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
