import type { LinesPort } from '@maintenance/application/ports/lines.port';
// What becomes of a pattern when a person reverts the fix of its task and the task lands one again, whatever order Spotlight hears of it in.
//
//   a merged, reverted, b merged; heard in that order                 // → fixing since b merged
//   the same, the revert heard last, or never and found by the sweep  // → fixing since b merged
//   a merged, reverted, b merged, b reverted                          // → waits for the team, because of the second revert
//   the same as the first, but a person dismissed it before b         // → stays dismissed
//   the same as the first, but a person refused a tool call before b   // → fixing since b merged
//   a merged, reverted, and the correction of the revert is sorted into the pattern first // → waits for the team, because of the revert
//   the same as the first, but nobody knows when a was reverted        // → waits for the team, because of the revert
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  revertKeyOf,
  revertTextOf,
} from '@maintenance/domain/value-objects/correction-revert';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { maintenanceSubscribers } from '@maintenance/presentation/events/maintenance.subscribers';
import {
  TASK_ACTED_ON,
  type TaskActedOnIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-acted-on.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const FILED_AT = new Date('2026-11-01T10:00:00.000Z');
const HOUR_MS = 60 * 60_000;
const HEARD_FROM = new Date(FILED_AT.getTime() + 20 * HOUR_MS);
const TASK = TaskId.of('fix_pattern_1');
const WORKSPACE = WorkspaceId.of('ws_1');

const hour = (hours: number): Date =>
  new Date(FILED_AT.getTime() + hours * HOUR_MS);

type Name = 'a' | 'b' | 'c';
type Fact =
  | { readonly kind: 'merge'; readonly of: Name; readonly hours: number }
  | { readonly kind: 'revert'; readonly of: Name; readonly hours: number }
  // A person refused one tool call of the task, and its run went on.
  | { readonly kind: 'refusal'; readonly hours: number };

const merge = (of: Name, hours: number): Fact => ({
  kind: 'merge',
  of,
  hours,
});
const revert = (of: Name, hours: number): Fact => ({
  kind: 'revert',
  of,
  hours,
});
const refusal = (hours: number): Fact => ({ kind: 'refusal', hours });

// What happened on GitHub and to the task, with when.
const TIMELINES: readonly (readonly Fact[])[] = [
  [merge('a', 1), revert('a', 2)],
  [merge('a', 1), revert('a', 2), merge('b', 3)],
  // In the same moment: nothing shows that b came after.
  [merge('a', 1), revert('a', 2), merge('b', 2)],
  // Both are parts of one fix, and the revert undid one of them.
  [merge('a', 1), merge('b', 2), revert('a', 3)],
  [merge('a', 1), revert('a', 2), merge('b', 3), revert('b', 4)],
  [merge('a', 1), revert('a', 2), merge('b', 3), revert('b', 4), merge('c', 5)],
  [merge('a', 1), revert('a', 2), refusal(3), merge('b', 4)],
  [merge('a', 1), revert('a', 2), refusal(3), merge('b', 3)],
  // It had landed again before.
  [merge('a', 1), revert('a', 2), merge('b', 3), refusal(4)],
];

const DECISIONS = [
  'a person dismisses it',
  'a person files it to another task',
] as const;

type Decision = (typeof DECISIONS)[number];
// What reaches Spotlight: a fact, by its place in the timeline, followed or only recorded as its event ran out of retries.
type Step = number | Decision | 'a sweep' | 'a correction' | 'a month';

const SORTED = ['first', 'before', 'folded', 'after'] as const;

type Sorted = (typeof SORTED)[number];

// Another correction than those the reverts leave: what a person said broke on the task of the fix, before the last revert or after everything else, or a revert on another task, after everything else.
const CORRECTED = ['it broke', 'it came back', 'another revert'] as const;

type Corrected = (typeof CORRECTED)[number];

interface History {
  readonly facts: readonly Fact[];
  // Whether Spotlight had dismissed the pattern first, as every pull request of its task had closed without a merge.
  readonly closed: boolean;
  // Whether nothing says when the last revert was made.
  readonly undated: boolean;
  // Whether the task had every pull request open from the start, or opened each only after the one before ended.
  readonly together: boolean;
  // Whether the task already knows how each ended before Spotlight follows any, as when the events come late.
  readonly late: boolean;
  // Whether the first sweep comes only once it no longer asks for the files of the merge, and the station has run on the new config since.
  readonly belated: boolean;
  // Whether GitHub sends no files when a run first shows the config, days after the station had its time, and does an hour later.
  readonly down: boolean;
  // When the correction that each revert leaves is sorted into the pattern: before Spotlight hears of anything, or right before or after it hears of the revert; folded: right before, by way of another pattern that is folded into it. Null when it goes into another pattern, or none.
  readonly sorted: Sorted | null;
  readonly corrected: Corrected | null;
  // The fact whose event is never followed.
  readonly lost: number | null;
  readonly steps: readonly Step[];
}

const insertedAnywhere = (
  steps: readonly Step[],
  more: Step,
): readonly (readonly Step[])[] =>
  Array.from({ length: steps.length + 1 }, (_, at) => [
    ...steps.slice(0, at),
    more,
    ...steps.slice(at),
  ]);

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

const UNSORTED: readonly History[] = TIMELINES.flatMap((facts) => {
  const all = facts.map((_, at) => at);
  const heard = orders(all).filter((each) => each.length === all.length);

  return [true, false].flatMap((together) =>
    [true, false].flatMap((late) => {
      const place = {
        facts,
        together,
        late,
        closed: false,
        undated: false,
        belated: false,
        down: false,
        sorted: null,
        corrected: null,
      };

      return heard.flatMap((steps): readonly History[] => [
        ...[null, ...all].flatMap((lost) => [
          { ...place, undated: true, lost, steps },
          // One with a pull request open was not dismissed.
          ...(together ? [] : [{ ...place, closed: true, lost, steps }]),
        ]),
        { ...place, lost: null, steps },
        ...all
          .filter((at) => facts[at]?.kind === 'revert')
          .flatMap((lost) =>
            [false, true].map((down) => ({
              ...place,
              belated: true,
              down,
              lost,
              steps,
            })),
          ),
        ...all.map((lost) => ({ ...place, lost, steps })),
        // Every later update of a reverted pull request names its revert again.
        ...all
          .filter((at) => facts[at]?.kind === 'revert')
          .map((at) => ({ ...place, lost: null, steps: [...steps, at] })),
        ...(facts.length > 4
          ? []
          : [...DECISIONS, 'a sweep' as const].flatMap((more) =>
              insertedAnywhere(steps, more).map((each) => ({
                ...place,
                lost: null,
                steps: each,
              })),
            )),
      ]);
    }),
  );
});

const isPlain = ({ facts, down, belated }: History): boolean =>
  facts.length <= 3 && !down && !belated;

// The correction that the revert leaves, sorted in at each point.
const WITH_ITS_CORRECTION = UNSORTED.filter(
  (each) =>
    isPlain(each) &&
    (each.lost === null || each.facts[each.lost]?.kind === 'revert'),
).flatMap((each) =>
  SORTED.filter(
    // After the revert it says nothing new, so a few show that.
    (sorted) => sorted !== 'after' || each.facts.length <= 2,
  ).map((sorted): History => ({ ...each, sorted })),
);

const WITH_ANOTHER_CORRECTION = UNSORTED.filter(
  (each) =>
    isPlain(each) &&
    (each.facts.length <= 2 ||
      each.steps.every((step) => typeof step === 'number')),
).flatMap((each) => {
  // Three facts already have many orders, so there the correction of the revert stays out. Only there a fix can stand, which a revert on another task then brings back.
  const isShort = each.facts.length <= 2;

  return CORRECTED.filter(
    (corrected) =>
      corrected !== 'another revert' ||
      (!isShort && !each.late && each.lost === null),
  ).flatMap((corrected) =>
    (isShort ? [null, 'before' as const] : [null]).flatMap((sorted) =>
      insertedAnywhere(each.steps, 'a correction').map((steps): History => ({
        ...each,
        corrected,
        sorted,
        steps,
      })),
    ),
  );
});

// The fix resolved the pattern a month before the last revert, which is followed, or only recorded.
const RESOLVED_FIRST = TIMELINES.filter(
  (facts) => itemAt(facts, facts.length - 1)?.kind === 'revert',
).flatMap((facts) =>
  [true, false].flatMap((together) =>
    [null, facts.length - 1].flatMap((lost) =>
      [null, 'before' as const, 'folded' as const].map((sorted): History => ({
        facts,
        together,
        late: false,
        closed: false,
        undated: false,
        belated: false,
        down: false,
        corrected: null,
        sorted,
        lost,
        steps: [
          ...facts.slice(1).map((_, at) => at),
          'a month',
          facts.length - 1,
        ],
      })),
    ),
  ),
);

const HISTORIES: readonly History[] = [
  ...UNSORTED,
  ...WITH_ITS_CORRECTION,
  ...WITH_ANOTHER_CORRECTION,
  ...RESOLVED_FIRST,
];

const urlOf = (name: Name): string =>
  `https://github.com/acme/api/pull/${{ a: 1, b: 2, c: 3 }[name]}`;
const revertUrlOf = (name: Name): string =>
  `https://github.com/acme/api/pull/${{ a: 11, b: 12, c: 13 }[name]}`;

const latest = <Kind extends Fact['kind']>(
  facts: readonly Fact[],
  kind: Kind,
): Extract<Fact, { kind: Kind }> | null =>
  facts
    .filter((each): each is Extract<Fact, { kind: Kind }> => each.kind === kind)
    .reduce<Extract<Fact, { kind: Kind }> | null>(
      (last, each) => (last !== null && last.hours >= each.hours ? last : each),
      null,
    );

const recordedRevert = (name: Name): Correction =>
  Correction.rehydrate({
    id: CorrectionId.of(`corr_${name}`),
    workspaceId: WORKSPACE,
    teamId: aFiledPattern('pattern_1', FILED_AT).teamId,
    lineId: aFiledPattern('pattern_1', FILED_AT).lineId,
    stationId: StationId.of('station_build'),
    taskId: TASK,
    runId: RunId.of('run_1'),
    source: 'revert',
    key: revertKeyOf(PullRequestUrl.of(revertUrlOf(name))),
    text: revertTextOf({
      by: PullRequestUrl.of(revertUrlOf(name)),
      reason: null,
    }),
    reverted: PullRequestUrl.of(urlOf(name)),
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: null,
    author: null,
    // The last update of the reverted pull request, long before its revert.
    at: FILED_AT,
    classification: null,
    outside: null,
    retraction: null,
    restoration: null,
    version: 1,
  });

oracleProperty({
  id: 'maintenance-relanded-fixes',
  law: {
    statement:
      'Once a person reverted the fix of a pattern’s task, the pattern waits for the team because of the last revert, unless the same task merged another pull request after it: then the pattern is being checked since that merge, never solved by it alone. A merge in the same moment as the revert does not count, and neither does one before it, nor any when nothing says when the fix was reverted. That a person refused one tool call of the task meanwhile decides nothing: its run goes on. All that also holds for a pattern Spotlight had dismissed because every pull request of its task had closed. The config of the fix that landed again is checked by the files of its own pull request, not of the reverted one, and by the same ones once GitHub sends no files any more. Nor does it go back to the team because the station did not take what was reverted, even when Spotlight found the revert days after the new merge and GitHub did not answer at once. The order in which Spotlight hears of the merges and reverts changes nothing, and once it followed each it needs no sweep for that. Neither does it change anything whether the correction that a revert leaves is sorted into the pattern before or after Spotlight follows the revert, or even the merge: that correction is no comeback after the fix, but the revert itself. A pattern that waits because of a revert is not filed by Spotlight itself. A person who says what broke before the fix is reverted changes nothing of this, although the pattern came back on that at once. Only a correction from after the last fix, or a revert on another task, brings a pattern back as an ordinary comeback, which Spotlight may file, and only while the fix stands. Hearing one again changes nothing either, nor does never following one, once it swept twice. The filing counts once: as merged while the fix is checked, as closed while the pattern waits. A notice of a revert is open exactly while the pattern waits because of it. Once a person dismissed the pattern after a revert, or filed it to another task, that stands whatever is heard later.',
    authority:
      "The owner's rule of 2026-12-26: a reverted fix that the same task lands again counts as fix merged, being checked. pattern.aggregate.spec.ts: 'counts as fix merged, being checked, once its task lands the reverted fix again with another pull request', 'stays with the team when nothing shows that the other pull request merged after the revert', 'moves no more once a person decided about it after the revert', 'stays with the team when nothing says when the fix was reverted, until something does', 'goes back to the team at the revert of the fix that landed again, as at the first, and at one in the same moment as the merge' and 'says the same of a revert whose correction it takes in first, wherever it was', 'names the revert of its fix also when it had come back already, as when a person says what broke first' and 'counts the fix that landed again after it had come back, unless it came back after that one'.",
    limits:
      'One task, at most three pull requests and two reverts, each pull request reverted once, and at most one merge after the last revert: with more, a revert heard late counts the fix from the last merge, and one heard in time from the first. GitHub always says when a pull request of the task merged. The corrections of the reverts in a history are sorted in at the same point of each, and only in histories of at most three facts, or a month after the fix. At most one other correction is made. A revert heard after the pattern was filed again or dismissed is not said on it, and the count of the old filing stays as merged. A revert that Spotlight records only after it said that the station did not take the fix leaves the pattern with the team, as it no longer waits on that task. The notices are those the pattern asks for, not the ones in the inbox.',
  },
  owns: [
    'src/contexts/maintenance/domain/value-objects/correction-revert.ts#revertedAfter',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.fixedAfter',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.landedAgainFollowed',
    'src/contexts/maintenance/application/services/follow-through.service.ts#FollowThrough.fixRevertedEarlier',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.taskFixReverted',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.landedAgain',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.revertedAgain',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.fixedAgain',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.isRevertOfItsFix',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.leavesRevert',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.revertedAfterComeback',
    'src/contexts/maintenance/domain/value-objects/fix-pull-request.ts#landedAgainAt',
  ],
  histories: HISTORIES,
  label: ({
    facts,
    closed,
    undated,
    together,
    late,
    belated,
    down,
    sorted,
    corrected,
    lost,
    steps,
  }) =>
    `${facts.map((each) => `${each.kind === 'refusal' ? 'task' : each.of} ${each.kind} at ${each.hours}h`).join(', ')}${undated ? ', the last revert at no known time' : ''};${closed ? ' first closed;' : ''} ${together ? 'opened together' : 'opened one by one'}${late ? ', heard late' : ''}${belated ? ', swept days later' : ''}${down ? ' while GitHub is down' : ''}${sorted === null ? '' : `, its corrections sorted in ${sorted}`}${corrected === null ? '' : `, corrected: ${corrected}`}${lost === null ? '' : `, never followed: ${lost}`}; heard: ${steps.join(', ')}`,
  resolve: (history: History) => history,
  model: ({ facts, undated, corrected }) => {
    const reverted = latest(facts, 'revert');
    const landed = latest(facts, 'merge');
    const stands =
      reverted &&
      landed &&
      !undated &&
      landed.of !== reverted.of &&
      landed.hours > reverted.hours;

    // An ordinary comeback after a fix that stands.
    if (stands && corrected !== null && corrected !== 'it broke') {
      return {
        state: 'surfaced',
        fixedAt: null,
        revertOf: null,
        merged: 1,
        closed: 0,
        filesItself: true,
        notices: [],
        files: null,
      };
    }

    return stands
      ? {
          state: 'fixing',
          fixedAt: hour(landed.hours).toISOString(),
          revertOf: null,
          merged: 1,
          closed: 0,
          filesItself: false,
          notices: [],
          files: [urlOf(landed.of)],
        }
      : {
          state: 'surfaced',
          fixedAt: null,
          revertOf: reverted && urlOf(reverted.of),
          merged: 0,
          closed: 1,
          filesItself: false,
          notices: reverted
            ? [
                undated
                  ? 'when it went back'
                  : hour(reverted.hours).toISOString(),
              ]
            : [],
          files: null,
        };
  },
  driver: noting(async (history, observe) => {
    const {
      facts,
      closed,
      undated,
      together,
      late,
      belated,
      down,
      sorted,
      corrected,
      lost,
      steps,
    } = history;
    let now = HEARD_FROM;
    let pattern: Pattern = closed
      ? aFiledPattern('pattern_1', FILED_AT).followed(
          [{ merged: false, closed: true }],
          FILED_AT,
        )
      : aFiledPattern('pattern_1', FILED_AT);
    const lastRevert = latest(facts, 'revert');
    const revertsKnown = new Set<Name>();
    // When the station first ran since it had its time to take the fix.
    let ranAt: Date | null = null;
    // Whether it ran on the config of the fix before that was reverted.
    let tookIt = false;
    // Whether GitHub answers nothing for now.
    let isDown = false;
    // Whether GitHub no longer sends the files of a pull request.
    let silent = false;
    let decided: { state: Pattern['state']; task: string | null } | null = null;
    const task = new Map<Name, 'open' | 'merged'>();
    const corrections = new Map<Name, Correction>();
    const notices = new Set<string>();

    pattern.pullEvents();

    for (const each of facts) {
      if (each.kind === 'merge' && (late || together)) {
        task.set(each.of, late ? 'merged' : 'open');
      }
    }

    const mergedAt = (name: Name): Date | null => {
      const fact = facts.find(
        (each) => each.kind === 'merge' && each.of === name,
      );

      return fact ? hour(fact.hours) : null;
    };
    const pullRequests = () =>
      [...task].map(([name, end]) => ({
        url: urlOf(name),
        merged: end === 'merged',
        closed: end === 'merged',
      }));
    const kept = (saved: Pattern) => {
      pattern = saved;

      for (const event of saved.pullEvents()) {
        if (event.kind === 'pattern.fix-reverted' && 'at' in event) {
          notices.add(new Date(String(event.at)).toISOString());
        } else if (
          event.kind === 'pattern.revert-over' &&
          'revertedAt' in event
        ) {
          notices.delete(new Date(String(event.revertedAt)).toISOString());
        }
      }
    };
    // As the grouping of corrections does, with the time that recording gives it: when it was reverted, or else when the pull request was updated.
    const sortedIn = (name: Name, hours: number) => {
      const member = {
        correctionId: CorrectionId.of(`corr_${name}`),
        taskId: TASK,
        stationId: StationId.of('station_build'),
        at:
          undated && lastRevert?.of === name
            ? new Date(HEARD_FROM.getTime() - HOUR_MS)
            : hour(hours),
        by: 'person' as const,
        revert: true,
      };
      const joined =
        sorted === 'folded'
          ? pattern.absorbed(
              Pattern.ofCorrection({
                id: PatternId.of(`pattern_${name}`),
                workspaceId: pattern.workspaceId,
                teamId: pattern.teamId,
                lineId: pattern.lineId,
                key: `key-of-${name}`,
                summary: 'Agents skip the null checks',
                type: 'codebase',
                member,
                surfaces: true,
              }),
              now,
              true,
            )
          : pattern.joined(member, true);

      if (joined !== pattern) {
        kept(joined);
      }
    };
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => (pattern.state === 'fixing' ? [pattern] : []),
        filedToTasks: async () => (pattern.state === 'filed' ? [pattern] : []),
        fixedIn: async (taskId) =>
          pattern.fixedIn?.equals(taskId) ? pattern : null,
        lock: async () => {},
        allFixedIn: async (taskId) =>
          pattern.fixedIn?.equals(taskId) ? [pattern] : [],
        cameBackAfter: async (taskId) =>
          pattern.cameBackAfter?.equals(taskId) ? [pattern] : [],
        allClosedIn: async (taskId) =>
          pattern.closedTask?.equals(taskId) ? [pattern] : [],
        closedInTasks: async () => (pattern.closedTask ? [pattern] : []),
        revertedIn: async (_workspace, urls) => {
          const fix = pattern.fixRevert?.fix;

          return fix && urls.some((each) => each.equals(fix)) ? [pattern] : [];
        },
        fixedInRevertedTasks: async () =>
          (pattern.state === 'resolved' || pattern.cameBackAfter !== null) &&
          corrections.size > 0
            ? [pattern]
            : [],
        waitingAfterReverts: async () =>
          pattern.fixRevert === null ? [] : [pattern],
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        afterEndedSearches: async () => [],
        awaitingChangeVerdict: async () => [],
        save: async (saved) => kept(saved),
      }),
      partial<CorrectionRepository>({
        ofTask: async (taskId) =>
          taskId.equals(TASK) ? [...corrections.values()] : [],
      }),
      partial<RecordCorrections>({
        decided: async () => {},
      }),
      partial<WorkPort>({
        taskWithPullRequest: async (_workspace, url) =>
          [...task.keys()].some((name) => urlOf(name) === url) ? TASK : null,
        task: async (id) =>
          id.equals(TASK)
            ? {
                id,
                workspaceId: pattern.workspaceId,
                teamId: pattern.teamId,
                lineId: pattern.lineId,
                title: 'Fix the null checks',
                finishedAt: null,
                pullRequests: pullRequests(),
              }
            : null,
        completedTask: async () => null,
        mergedPullRequests: async () =>
          [...task].flatMap(([name, end]) => {
            const at = mergedAt(name);

            return end === 'merged' && at
              ? [{ taskId: TASK, url: urlOf(name), mergedAt: at }]
              : [];
          }),
        handBackAwaited: async () => null,
      }),
      partial({}),
      partial<StationConfigChecks>({
        configFilesOf: async (_pattern, merged, givingUp) => {
          if (isDown && !givingUp) {
            throw new Error('GitHub does not answer');
          }

          return silent || isDown ? null : merged;
        },
        // The station took what the new fix changed, and what was reverted only when that stood for a month. Until it ran, the config stays to be checked.
        read: async (checked) => ({
          before: { agentFingerprint: 'before', config: null },
          since: ranAt
            ? [
                {
                  beganAt: ranAt,
                  agentFingerprint:
                    !tookIt &&
                    checked.configFix?.files?.some((file) =>
                      facts.some(
                        (each) =>
                          each.kind === 'revert' && urlOf(each.of) === file,
                      ),
                    )
                      ? 'before'
                      : 'after',
                  config: null,
                },
              ]
            : [],
        }),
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
          if (!isDown) {
            throw new Error(JSON.stringify(context));
          }
        },
      }),
      entriesApart(() => now).apart,
      partial<PullRequestMergesPort>({
        mergedAt: async () =>
          new Map(
            facts.flatMap((each) =>
              each.kind === 'revert' && !(undated && each === lastRevert)
                ? [[revertUrlOf(each.of), hour(each.hours)] as const]
                : [],
            ),
          ),
      }),
    );

    // Everything of Maintenance that hears of what a person did on a task.
    const actionHeardBy = maintenanceSubscribers(
      partial<RecordCorrections>({ actedOn: async () => {} }),
      partial({}),
      following,
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
      partial({}),
    ).filter((each) => each.kinds.includes(TASK_ACTED_ON));

    const hear = async (fact: Fact, followed: boolean) => {
      if (fact.kind === 'refusal') {
        for (const each of followed ? actionHeardBy : []) {
          await each.handle(refused(now), anOutboxRecord());
        }
        return;
      }

      // GitHub names a merge or a revert only of a pull request that merged, which the task keeps before Spotlight follows it.
      task.set(fact.of, 'merged');

      if (fact.kind === 'revert') {
        revertsKnown.add(fact.of);

        // The correction and the revert are followed apart, so either can be first.
        if (!together || !followed) {
          corrections.set(fact.of, recordedRevert(fact.of));
        }
      }

      if (!followed) {
        return;
      }

      if (fact.kind === 'merge') {
        await following.closed({
          workspaceId: WORKSPACE,
          pullRequest: urlOf(fact.of),
          merged: true,
          closedAt: hour(fact.hours),
          recordedAt: now,
        });
      } else {
        await following.reverted({
          workspaceId: WORKSPACE,
          pullRequest: urlOf(fact.of),
          revertedBy: revertUrlOf(fact.of),
          reason: null,
          recordedAt: now,
        });
        corrections.set(fact.of, recordedRevert(fact.of));
      }
    };

    const standing = () => ({
      state: pattern.state,
      fixedAt: pattern.fixingSince?.toISOString() ?? null,
      revertOf: pattern.fixRevert?.fix?.value ?? null,
      merged: pattern.history.merged,
      closed: pattern.history.closed,
      filesItself: pattern.filesAutomatically,
      notices: [...notices].map((each) =>
        pattern.fixRevert?.madeAt === null &&
        each === pattern.fixRevert.at.toISOString()
          ? 'when it went back'
          : each,
      ),
      files: pattern.configFix?.files ?? null,
    });
    // Where each step leaves it once the task knows how each ended and every revert is followed.
    const since = new Set<string>();
    const take = async (step: Step) => {
      now = new Date(now.getTime() + HOUR_MS);

      if (step === 'a correction') {
        const joined = pattern.joined(
          {
            correctionId: CorrectionId.of('corr_other'),
            taskId:
              corrected === 'another revert' ? TaskId.of('another_task') : TASK,
            stationId: StationId.of('station_build'),
            at: hour(
              corrected === 'it broke' ? (lastRevert?.hours ?? 0) - 0.5 : 9,
            ),
            by: 'person',
            revert: corrected === 'another revert',
          },
          true,
        );

        if (joined !== pattern) {
          kept(joined);
        }
      } else if (step === 'a month') {
        now = new Date(now.getTime() + 31 * 24 * HOUR_MS);
        ranAt = now;
        tookIt = true;
        await following.processDue();

        if (pattern.state !== 'resolved') {
          throw new Error(`a quiet month left it ${pattern.state}`);
        }
      } else if (step === 'a sweep') {
        await following.processDue();
      } else if (typeof step === 'number') {
        const fact = itemAt(facts, step);

        if (
          fact?.kind === 'revert' &&
          (sorted === 'before' || sorted === 'folded')
        ) {
          sortedIn(fact.of, fact.hours);
        }
        if (fact) {
          await hear(fact, step !== lost);
        }
        if (fact?.kind === 'revert' && sorted === 'after') {
          sortedIn(fact.of, fact.hours);
        }
      } else if (pattern.state === 'surfaced') {
        kept(
          step === 'a person dismisses it'
            ? pattern.dismissed(UserId.of('user_1'), now)
            : pattern.filed(
                { kind: 'task', taskId: TaskId.of('another_task') },
                now,
              ),
        );
        decided = {
          state: pattern.state,
          task: pattern.fixedIn?.value ?? null,
        };
      }
    };

    if (sorted === 'first') {
      for (const fact of facts) {
        if (fact.kind === 'revert') {
          sortedIn(fact.of, fact.hours);
        }
      }
    }

    for (const step of steps) {
      await take(step);

      // A comeback after everything else moves it once more.
      if (
        late &&
        lost === null &&
        (corrected === null || corrected === 'it broke') &&
        facts.every(
          (each) => each.kind !== 'revert' || revertsKnown.has(each.of),
        )
      ) {
        since.add(JSON.stringify(standing()));
      }
    }
    const places = [...since].map((each): unknown => JSON.parse(each));
    // One place, or every one it moved through; null when nothing was heard so late.
    observe(
      'since the last revert',
      places.length > 1 ? places : (itemAt(places, 0) ?? null),
    );
    // The events alone, once each was followed, leave it where the sweeps do.
    observe('heard', lost === null ? standing() : null);

    if (belated) {
      now = new Date(now.getTime() + 30 * HOUR_MS);
      await take('a sweep');
      now = new Date(now.getTime() + 5 * 24 * HOUR_MS);
      ranAt = now;
      isDown = down;
      await take('a sweep');
      isDown = false;
      await take('a sweep');
      observe('decided', decided);
      observe('taken', standing());
      return;
    }

    await take('a sweep');
    await take('a sweep');

    observe('decided', decided);
    observe('standing', {
      state: pattern.state,
      task: pattern.fixedIn?.value ?? null,
    });
    observe('pattern', standing());

    silent = true;
    for (const [at, fact] of facts.entries()) {
      if (fact.kind === 'revert') {
        await take(at);
      }
    }
    now = new Date(now.getTime() + 48 * HOUR_MS);
    await take('a sweep');
    observe('without the files', lost === null ? standing() : null);
  }),
  check: (history, observations, expected): Verdict => {
    const decided = seen(observations, 'decided');

    if (history.belated) {
      return (
        differs('error', 'no errors', seen(observations, 'error'), null) ??
        (decided === null
          ? differs(
              'taken',
              'being checked no more for a config that the station took',
              seen(observations, 'taken'),
              { ...expected, files: null },
            )
          : null) ??
        pass
      );
    }

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      (decided === null && seen(observations, 'heard') !== null
        ? differs(
            'heard',
            'where the last revert and merge leave it, before any sweep',
            seen(observations, 'heard'),
            expected,
          )
        : null) ??
      (decided === null && seen(observations, 'since the last revert') !== null
        ? differs(
            'since the last revert',
            'where the last revert and merge leave it, from when it heard the reverts',
            seen(observations, 'since the last revert'),
            expected,
          )
        : null) ??
      (decided === null
        ? differs(
            'pattern',
            'where the last revert and merge leave it',
            seen(observations, 'pattern'),
            expected,
          )
        : differs(
            'standing',
            'where a person put it',
            seen(observations, 'standing'),
            decided,
          )) ??
      (decided === null && seen(observations, 'without the files') !== null
        ? differs(
            'without the files',
            'where it was, while GitHub sends no files and names each revert again',
            seen(observations, 'without the files'),
            expected,
          )
        : null) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it is solved by the merge alone',
      law: 'where the last revert and merge leave it',
      history: { enumerated: 0 },
      corrupt: saying('pattern', {
        state: 'resolved',
        fixedAt: null,
        revertOf: null,
        merged: 1,
        closed: 0,
        notices: [],
        files: null,
      }),
    },
    {
      name: 'a revert heard late sends it back until the next sweep',
      law: 'where the last revert and merge leave it, before any sweep',
      history: { enumerated: 0 },
      corrupt: saying('heard', {
        state: 'fixing',
        fixedAt: null,
        revertOf: null,
        merged: 1,
        closed: 0,
        notices: [],
        files: null,
      }),
    },
    {
      name: 'a revert heard late sends it back until a merge is heard again',
      law: 'where the last revert and merge leave it, from when it heard the reverts',
      history: { enumerated: 0 },
      corrupt: saying('since the last revert', { state: 'surfaced' }),
    },
    {
      name: 'it goes back to the team for the files of the reverted fix',
      law: 'being checked no more for a config that the station took',
      history: { enumerated: HISTORIES.findIndex((each) => each.belated) },
      corrupt: saying('taken', { state: 'surfaced', files: ['a'] }),
    },
    {
      name: 'files that GitHub does not send count as none',
      law: 'where it was, while GitHub sends no files and names each revert again',
      history: { enumerated: 0 },
      corrupt: saying('without the files', { state: 'fixing', files: null }),
    },
    {
      name: 'a person’s decision does not stand',
      law: 'where a person put it',
      history: { enumerated: 0 },
      corrupt: (trace) =>
        saying('decided', { state: 'dismissed', task: null })(trace),
    },
  ],
});
