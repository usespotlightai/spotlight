import type {
  ChangeOutcomeAsk,
  ChangeOutcomesPort,
} from '@maintenance/application/ports/change-outcomes.port';
import type {
  LinesPort,
  MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
import type {
  RoutesPort,
  SearchAsk,
  SearchProgress,
} from '@maintenance/application/ports/routes.port';
import type { RunCountsPort } from '@maintenance/application/ports/run-counts.port';
import type {
  AwaitedHandBack,
  CompletedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  Pattern,
  RESOLVED_AFTER_MS,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aConfigFixPattern,
  aFiledPattern,
  aFixingPattern,
  aSearchedPattern,
  memberOf,
  searchedBeforeStationsWereKept,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import {
  CHANGE_VERDICT_WINDOW_MS,
  CORRECTION_LAG_MS,
  type Recurrences,
  type StationOutcome,
} from '@maintenance/domain/services/config-change-verdict';
import {
  CONFIG_FIX_TAKES_EFFECT_WITHIN_MS,
  type StationConfigRead,
} from '@maintenance/domain/services/config-fix';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  revertKeyOf,
  revertTextOf,
} from '@maintenance/domain/value-objects/correction-revert';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const quietLogger = partial<LoggerPort>({ info: () => {}, warn: () => {} });

const outcomesFake = partial<ChangeOutcomesPort>({});

const NO_LINES = partial<LinesPort>({ all: async () => [] });

const FIXED_AT = new Date('2026-10-01T10:00:00.000Z');
const LATER = new Date(FIXED_AT.getTime() + RESOLVED_AFTER_MS + 1);
const COMPLETED_AT = new Date(FIXED_AT.getTime() + 60 * 60 * 1000);

describe('following maintenance through', () => {
  it('resolves the other quiet patterns when one changed since the sweep read it', async () => {
    const changed = aFixingPattern('pattern_changed', FIXED_AT);
    const quiet = aFixingPattern('pattern_quiet', FIXED_AT);
    const saved: Pattern[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => [changed, quiet],
        afterEndedSearches: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
        save: async (pattern) => {
          if (pattern.id.equals(changed.id)) {
            throw new PatternVersionConflictError();
          }
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({}),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => LATER, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_quiet', 'resolved'],
    ]);
  });

  it.each(['fixing', 'resolvedBySearch', 'awaitingChangeVerdict'] as const)(
    'follows the others through when one of %s cannot be',
    async (step) => {
      const failing = (id: string) =>
        Object.defineProperty(aSearchedPattern(id, FIXED_AT), 'searchFix', {
          get: () => {
            throw new Error('unreadable');
          },
        });
      const bad = failing('pattern_bad');
      const good = failing('pattern_good');
      const { apart, logged } = entriesApart(() => LATER);
      const following = new FollowThrough(
        partial<PatternRepository>({
          followingSearches: async () => [],
          resolvedBySearch: async () => [],
          awaitingChangeVerdict: async () => [],
          fixing: async () => [],
          afterEndedSearches: async () => [],
          filedToTasks: async () => [],
          fixedInRevertedTasks: async () => [],
          waitingAfterReverts: async () => [],
          closedInTasks: async () => [],
          [step]: async () => [bad, good],
          save: async () => {},
        }),
        partial<CorrectionRepository>({ ofTask: async () => [] }),
        partial<RecordCorrections>({}),
        partial<WorkPort>({}),
        partial<RoutesPort>({
          progress: async () => {
            throw new Error('unreadable');
          },
        }),
        partial<StationConfigChecks>({}),
        NO_LINES,
        partial<PatternFiling>({}),
        partial<RunCountsPort>({}),
        outcomesFake,
        partial<PatternSignals>({}),
        { now: () => LATER, sleep: async () => {} },
        { inTransaction: (work) => work() },
        quietLogger,
        apart,
        partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
      );

      await following.processDue();

      expect(logged.map((each) => each['patternId'])).toEqual([
        'pattern_bad',
        'pattern_good',
      ]);
    },
  );

  const ENDED_BECAUSE =
    'Spotlight did not replay the candidate: the search reached its ceiling first.';

  const followingSearches = (
    patterns: readonly Pattern[],
    progress: (ask: SearchAsk) => SearchProgress,
    saved: Pattern[],
  ) => {
    const asked: SearchAsk[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => [...patterns],
        afterEndedSearches: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
        awaitingChangeVerdict: async () => [],
        resolvedBySearch: async () => [],
        followingSearches: async (_since, workspaceId) =>
          patterns.filter((each) => each.workspaceId.equals(workspaceId)),
        lock: async () => {},
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        progress: async (ask) => {
          asked.push(ask);
          return progress(ask);
        },
      }),
      partial<StationConfigChecks>({}),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => FIXED_AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    return { following, asked };
  };

  it('sends a pattern back to the team once the station search it went to settled without a config change', async () => {
    const ended = aSearchedPattern('pattern_ended', FIXED_AT);
    const running = aSearchedPattern('pattern_running', FIXED_AT);
    const saved: Pattern[] = [];
    const { following, asked } = followingSearches(
      [ended, running],
      (ask) =>
        ask.patternId.equals(ended.id)
          ? {
              state: 'ended',
              reason: ENDED_BECAUSE,
              waitsFor: 'team',
              comparedOn: null,
              handOver: null,
            }
          : { state: 'searching' },
      saved,
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(asked.map((each) => each.stationId.value)).toEqual([
      'station_build',
      'station_build',
    ]);
    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_ended', 'surfaced'],
    ]);
    expect(saved[0]?.pullEvents()).toContainEqual(
      expect.objectContaining({
        kind: 'pattern.search-ended',
        reason: ENDED_BECAUSE,
      }),
    );
  });

  it('sends the other patterns back when a person changed one while the search settled', async () => {
    const changed = aSearchedPattern('pattern_changed', FIXED_AT);
    const ended = aSearchedPattern('pattern_ended', FIXED_AT);
    const saved: Pattern[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [changed, ended],
        lock: async () => {},
        save: async (pattern) => {
          if (pattern.id.equals(changed.id)) {
            throw new PatternVersionConflictError();
          }
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        progress: async () => ({
          state: 'ended',
          reason: ENDED_BECAUSE,
          waitsFor: 'team',
          comparedOn: null,
          handOver: null,
        }),
      }),
      partial<StationConfigChecks>({}),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => FIXED_AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_ended', 'surfaced'],
    ]);
  });

  it('keeps a pattern fixing while its search proposed a config change, or when no search holds it', async () => {
    const saved: Pattern[] = [];

    for (const progress of [
      { state: 'proposed', pullRequest: { state: 'open', url: null } },
      { state: 'gone' },
    ] as const) {
      const { following } = followingSearches(
        [aSearchedPattern(`pattern_${progress.state}`, FIXED_AT)],
        () => progress,
        saved,
      );

      await following.searchSettled(WorkspaceId.of('ws_1'));
    }

    expect(saved).toEqual([]);
  });

  it('keeps the link of the config pull request its search opened, once, while the team has not merged it (R10-28)', async () => {
    const opened = PullRequestUrl.of('https://github.com/acme/config/pull/573');
    const saved: Pattern[] = [];
    const { following } = followingSearches(
      [aSearchedPattern('pattern_opened', FIXED_AT)],
      () => ({
        state: 'proposed',
        pullRequest: { state: 'open', url: opened },
      }),
      saved,
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(saved.map((each) => [each.state, each.searchPullRequest])).toEqual([
      ['fixing', opened],
    ]);
  });

  it('finds on its sweep a pattern whose search ended while nothing heard it, as one stuck since before this release', async () => {
    const saved: Pattern[] = [];
    const { following } = followingSearches(
      [
        aSearchedPattern('pattern_stuck', FIXED_AT),
        aFixingPattern('pattern_task', FIXED_AT),
      ],
      () => ({
        state: 'ended',
        reason: ENDED_BECAUSE,
        waitsFor: 'team',
        comparedOn: null,
        handOver: null,
      }),
      saved,
    );

    await following.processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_stuck', 'surfaced'],
    ]);
  });

  it('follows a search again once it reopened its gate after it ended, and picked or waits (DOP-21)', async () => {
    const endedOf = (id: string) =>
      aSearchedPattern(id, FIXED_AT).searchEnded(ENDED_BECAUSE, FIXED_AT);
    const progressOf: Record<string, SearchProgress> = {
      pattern_waiting: { state: 'waiting', reason: 'Waiting for 6 more.' },
      pattern_picked: {
        state: 'proposed',
        pullRequest: { state: 'open', url: null },
      },
      pattern_closed: {
        state: 'proposed',
        pullRequest: { state: 'closed', reason: 'Closed by a person.' },
      },
      pattern_ended: {
        state: 'ended',
        reason: ENDED_BECAUSE,
        waitsFor: 'team',
        comparedOn: null,
        handOver: null,
      },
    };
    const saved: Pattern[] = [];
    const { following } = followingSearches(
      Object.keys(progressOf).map(endedOf),
      (ask) => progressOf[ask.patternId.value] ?? { state: 'gone' },
      saved,
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(
      saved.map((each) => [each.id.value, each.state, each.route?.kind]),
    ).toEqual([
      ['pattern_waiting', 'fixing', 'search'],
      ['pattern_picked', 'fixing', 'search'],
      ['pattern_ended', 'surfaced', undefined],
    ]);
    expect(saved[1]?.searchEnd).toBeNull();
  });

  it('follows a search again whose proven fix it ended on now waits for another config pull request, saying so (R11-P1-104)', async () => {
    const reason =
      'A proven fix waits for config pull request #1085 to merge or close.';
    const since = new Date(FIXED_AT.getTime() + 60 * 1000);
    const saved: Pattern[] = [];
    const { following } = followingSearches(
      [
        aSearchedPattern('pattern_stranded', FIXED_AT).searchEnded(
          'A config pull request for the station is open.',
          FIXED_AT,
        ),
      ],
      () => ({
        state: 'proposed',
        pullRequest: { state: 'blocked', reason, since },
      }),
      saved,
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(firstOf(saved)).toMatchObject({
      state: 'fixing',
      searchEnd: null,
      searchBlock: { since, reason },
    });
  });

  it('keeps what an ended search compared on, once, for a search that ended before Spotlight kept it (DOP-33)', async () => {
    const saved: Pattern[] = [];
    const { following } = followingSearches(
      [
        aSearchedPattern('pattern_ended', FIXED_AT).searchEnded(
          ENDED_BECAUSE,
          FIXED_AT,
        ),
        aSearchedPattern('pattern_known', FIXED_AT).searchEnded(
          ENDED_BECAUSE,
          FIXED_AT,
          'team',
          '{"mode":"judged-claim"}',
        ),
        aSearchedPattern('pattern_moved', FIXED_AT).searchEnded(
          'Its corrections are about work done at Code Review, not at Build, where it was searched.',
          FIXED_AT,
        ),
      ],
      () => ({
        state: 'ended',
        reason: ENDED_BECAUSE,
        waitsFor: 'team',
        comparedOn: null,
        handOver: null,
      }),
      saved,
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(
      saved.map((each) => [each.id.value, each.searchEnd?.comparedOn]),
    ).toEqual([['pattern_ended', 'success']]);
  });

  it('takes up the merge of a config pull request its ended search opened after all (DOP-21)', async () => {
    const url = PullRequestUrl.of('https://github.com/acme/config/pull/252');
    const ended = aSearchedPattern('pattern_merged', FIXED_AT).searchEnded(
      ENDED_BECAUSE,
      FIXED_AT,
    );
    const saved: Pattern[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        lock: async () => {},
        followingSearches: async () => [ended],
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({}),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        progress: async () => ({
          state: 'proposed',
          pullRequest: {
            state: 'merged',
            url,
            repository: 'acme/config',
            path: 'delivery.tf',
            mergedAt: COMPLETED_AT,
            basedOn: 'config_live',
            fingerprint: 'config_fix',
            appliedAt: null,
            revert: null,
          },
        }),
      }),
      partial<StationConfigChecks>({
        filesOfChange: async () => ['delivery.tf'],
      }),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => COMPLETED_AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(saved[0]).toMatchObject({
      state: 'fixing',
      fixingSince: COMPLETED_AT,
      searchFix: {
        pullRequest: url,
        mergedAt: COMPLETED_AT,
        basedOn: 'config_live',
        fingerprint: 'config_fix',
        // Not seen live yet: no run counts for it.
        takenAt: null,
      },
      history: { filed: 1, merged: 1, closed: 0 },
    });
  });

  it('finds on its sweep a pattern left with an ended search that has since proposed a change (DOP-21)', async () => {
    const ended = aSearchedPattern('pattern_ccb', FIXED_AT).searchEnded(
      ENDED_BECAUSE,
      FIXED_AT,
    );
    const saved: Pattern[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
        awaitingChangeVerdict: async () => [],
        resolvedBySearch: async () => [],
        afterEndedSearches: async () => [ended],
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        progress: async () => ({
          state: 'proposed',
          pullRequest: { state: 'open', url: null },
        }),
      }),
      partial<StationConfigChecks>({}),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => FIXED_AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_ccb', 'fixing'],
    ]);
  });

  describe('a fix that changed the station config', () => {
    const PULL_REQUEST = 'https://github.com/acme/api/pull/161';

    const SKILL_FILE = 'skills/core/tidepool-conventions/SKILL.md';

    const merging = (
      configFiles: readonly string[] | Error,
      others: readonly {
        url: string;
        merged: boolean;
        closed: boolean;
        mergedAt: Date;
      }[] = [],
      filed = aFiledPattern(
        'pattern_config',
        new Date(FIXED_AT.getTime() - 10 * 24 * 60 * 60 * 1000),
      ),
    ) => {
      const saved: Pattern[] = [];
      const asked: string[][] = [];
      const givingUp: boolean[] = [];
      let decided = 0;
      const following = new FollowThrough(
        partial<PatternRepository>({
          fixedIn: async () => (filed.fixedIn ? filed : null),
          revertedIn: async () => [],
          cameBackAfter: async () => [],
          allClosedIn: async () => (filed.closedTask ? [filed] : []),
          lock: async () => {},
          allFixedIn: async () => (filed.fixedIn ? [filed] : []),
          save: async (pattern) => {
            saved.push(pattern);
          },
        }),
        partial<CorrectionRepository>({ ofTask: async () => [] }),
        partial<RecordCorrections>({
          decided: async () => {
            decided += 1;
          },
        }),
        partial<WorkPort>({
          taskWithPullRequest: async () => TaskId.of('fix_pattern_config'),
          task: async (taskId) => ({
            id: taskId,
            workspaceId: filed.workspaceId,
            teamId: filed.teamId,
            lineId: filed.lineId,
            title: 'Fix it',
            finishedAt: null,
            pullRequests: others,
          }),
          mergedPullRequests: async (taskIds) =>
            taskIds.flatMap((taskId) =>
              others.map(({ url, mergedAt }) => ({ taskId, url, mergedAt })),
            ),
        }),
        partial<RoutesPort>({}),
        partial<StationConfigChecks>({
          configFilesOf: async (_pattern, merged, givesUp) => {
            asked.push([...merged]);
            givingUp.push(givesUp);

            if (configFiles instanceof Error && !givesUp) {
              throw configFiles;
            }

            return configFiles instanceof Error ? null : configFiles;
          },
        }),
        NO_LINES,
        partial<PatternFiling>({}),
        partial<RunCountsPort>({}),
        outcomesFake,
        partial<PatternSignals>({}),
        { now: () => FIXED_AT, sleep: async () => {} },
        { inTransaction: (work) => work() },
        quietLogger,
        entriesApart(() => new Date()).apart,
        partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
      );

      return { following, saved, asked, givingUp, decided: () => decided };
    };

    it('checks the config of a fix that merged after Spotlight dismissed its pattern', async () => {
      const dismissed = aFiledPattern('pattern_config', FIXED_AT).followed(
        [{ merged: false, closed: true }],
        FIXED_AT,
      );
      const { following, saved } = merging([SKILL_FILE], [], dismissed);

      await following.closed({
        workspaceId: WorkspaceId.of('ws_1'),
        pullRequest: PULL_REQUEST,
        merged: true,
        closedAt: null,
        recordedAt: FIXED_AT,
      });

      expect(saved.map((each) => [each.state, each.configFix?.files])).toEqual([
        ['fixing', [SKILL_FILE]],
      ]);
    });

    it('counts a fix from its merge when another pull request of its task closed later', async () => {
      const mergedAt = new Date(FIXED_AT.getTime() - 5 * 24 * 60 * 60 * 1000);
      const { following, saved } = merging(
        [SKILL_FILE],
        [
          {
            url: 'https://github.com/acme/api/pull/160',
            merged: true,
            closed: true,
            mergedAt,
          },
        ],
      );

      await following.closed({
        workspaceId: WorkspaceId.of('ws_1'),
        pullRequest: PULL_REQUEST,
        merged: false,
        closedAt: null,
        recordedAt: FIXED_AT,
      });

      expect(saved.map((each) => each.configFix?.mergedAt)).toEqual([mergedAt]);
    });

    it('counts a fix from when GitHub closed its pull request, not from when Spotlight recorded that', async () => {
      const mergedAt = new Date(FIXED_AT.getTime() - 60 * 60 * 1000);
      const { following, saved } = merging([SKILL_FILE]);

      await following.closed({
        workspaceId: WorkspaceId.of('ws_1'),
        pullRequest: PULL_REQUEST,
        merged: true,
        closedAt: mergedAt,
        recordedAt: FIXED_AT,
      });

      expect(saved.map((each) => each.configFix?.mergedAt)).toEqual([mergedAt]);
    });

    it('checks the config of a merged fix that changed files of the station config', async () => {
      const { following, saved, asked } = merging([SKILL_FILE]);

      await following.closed({
        workspaceId: WorkspaceId.of('ws_1'),
        pullRequest: PULL_REQUEST,
        merged: true,
        closedAt: null,
        recordedAt: FIXED_AT,
      });

      expect(asked).toEqual([[PULL_REQUEST]]);
      expect(saved.map((each) => [each.state, each.checksConfigFix])).toEqual([
        ['fixing', true],
      ]);
      expect(saved[0]?.configFix).toEqual({
        mergedAt: FIXED_AT,
        files: [SKILL_FILE],
        unappliedAt: null,
        unappliedParts: null,
      });
    });

    it('lets the outbox deliver the close again while GitHub does not send the files, then follows the fix without checking its config', async () => {
      const { following, saved, givingUp, decided } = merging(
        new Error('GitHub is down'),
      );
      const closed = (recordedAt: Date) =>
        following.closed({
          workspaceId: WorkspaceId.of('ws_1'),
          pullRequest: PULL_REQUEST,
          merged: true,
          closedAt: null,
          recordedAt,
        });

      await expect(closed(FIXED_AT)).rejects.toThrow('GitHub is down');
      expect([saved, decided()]).toEqual([[], 0]);

      await closed(new Date(FIXED_AT.getTime() - 60 * 60 * 1000));

      expect(givingUp).toEqual([false, true]);
      expect(decided()).toBe(1);
      expect(saved.map((each) => [each.state, each.configFix])).toEqual([
        ['fixing', null],
      ]);
    });

    it('does not check the config of a merged fix of the code', async () => {
      const { following, saved } = merging([]);

      await following.closed({
        workspaceId: WorkspaceId.of('ws_1'),
        pullRequest: PULL_REQUEST,
        merged: true,
        closedAt: null,
        recordedAt: FIXED_AT,
      });

      expect(saved.map((each) => [each.state, each.configFix])).toEqual([
        ['fixing', null],
      ]);
    });

    const sweeping = (
      patterns: readonly Pattern[],
      read: StationConfigRead,
      now: Date,
    ) => {
      const saved: Pattern[] = [];
      const reads: Date[] = [];
      const following = new FollowThrough(
        partial<PatternRepository>({
          followingSearches: async () => [],
          resolvedBySearch: async () => [],
          awaitingChangeVerdict: async () => [],
          fixing: async () => [...patterns],
          afterEndedSearches: async () => [],
          filedToTasks: async () => [],
          fixedInRevertedTasks: async () => [],
          waitingAfterReverts: async () => [],
          closedInTasks: async () => [],
          save: async (pattern) => {
            saved.push(pattern);
          },
        }),
        partial<CorrectionRepository>({ ofTask: async () => [] }),
        partial<RecordCorrections>({}),
        partial<WorkPort>({}),
        partial<RoutesPort>({}),
        partial<StationConfigChecks>({
          read: async (_pattern, mergedAt) => {
            reads.push(mergedAt);
            return read;
          },
        }),
        NO_LINES,
        partial<PatternFiling>({}),
        partial<RunCountsPort>({}),
        outcomesFake,
        partial<PatternSignals>({}),
        { now: () => now, sleep: async () => {} },
        { inTransaction: (work) => work() },
        quietLogger,
        entriesApart(() => new Date()).apart,
        partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
      );

      return { following, saved, reads };
    };

    const UP = new Date(FIXED_AT.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS);
    // A config whose tidepool-conventions skill has the files named by the fingerprint.
    const configOf = (fingerprint: string) => ({
      agentFingerprint: fingerprint,
      config: {
        prompt: null,
        skills: [{ key: 'tidepool-conventions', hash: fingerprint }],
        settings: 'settings',
      },
    });
    const ran = (fingerprint: string, beganAt: Date) => ({
      beganAt,
      ...configOf(fingerprint),
    });
    const BEFORE = configOf('fp_old');
    const SOON = new Date(FIXED_AT.getTime() + 60 * 60 * 1000);

    it('sends the pattern back to the team when the runs since the merge still use the old config', async () => {
      const { following, saved, reads } = sweeping(
        [
          aConfigFixPattern('pattern_config', FIXED_AT),
          aFixingPattern('pattern_code', FIXED_AT),
        ],
        { before: BEFORE, since: [ran('fp_old', UP), ran('fp_old', SOON)] },
        UP,
      );

      await following.processDue();

      expect(reads).toEqual([FIXED_AT]);
      expect(saved.map((each) => [each.id.value, each.state])).toEqual([
        ['pattern_config', 'surfaced'],
      ]);
      expect(saved[0]?.configFix).toEqual({
        mergedAt: FIXED_AT,
        files: [SKILL_FILE],
        unappliedAt: UP,
        unappliedParts: [{ kind: 'skill', key: 'tidepool-conventions' }],
      });
      expect(saved[0]?.pullEvents()).toContainEqual(
        expect.objectContaining({ kind: 'pattern.surfaced' }),
      );
    });

    it('sends the pattern back rather than resolving it when both are due', async () => {
      const { following, saved } = sweeping(
        [aConfigFixPattern('pattern_config', FIXED_AT)],
        { before: BEFORE, since: [ran('fp_old', UP)] },
        LATER,
      );

      await following.processDue();

      expect(saved.map((each) => each.state)).toEqual(['surfaced']);
    });

    it('stops checking once a run since the merge uses a new config', async () => {
      const { following, saved } = sweeping(
        [aConfigFixPattern('pattern_config', FIXED_AT)],
        { before: BEFORE, since: [ran('fp_new', UP), ran('fp_old', SOON)] },
        UP,
      );

      await following.processDue();

      expect(saved.map((each) => [each.state, each.configFix])).toEqual([
        ['fixing', null],
      ]);
    });

    it('keeps checking while no run since the time was up shows the config', async () => {
      const { following, saved } = sweeping(
        [aConfigFixPattern('pattern_config', FIXED_AT)],
        { before: BEFORE, since: [ran('fp_old', SOON)] },
        new Date(UP.getTime() + 24 * 60 * 60 * 1000),
      );

      await following.processDue();

      expect(saved).toEqual([]);
    });
  });

  const FIX = 'https://github.com/acme/api/pull/155';
  const REVERT = 'https://github.com/acme/api/pull/162';
  const REVERTED_AT = new Date(FIXED_AT.getTime() + 60 * 60_000);
  const BECAUSE = 'It hides slow tests instead of fixing them.';

  const followingReverts = (
    read: Pattern,
    corrections: readonly Correction[],
    saved: Pattern[],
    pullRequests: readonly {
      readonly url: string;
      readonly mergedAt: Date | null;
    }[] = [{ url: FIX, mergedAt: FIXED_AT }],
    configFilesOf: StationConfigChecks['configFilesOf'] = async () => [],
    madeAt: ReadonlyMap<string, Date> = new Map([[REVERT, REVERTED_AT]]),
    now: () => Date = () => FIXED_AT,
    // When a run that still used the config from before the fix began.
    unmovedAt: readonly Date[] = [],
    // What another writer saves while this one waits for its lock.
    meanwhile: (pattern: Pattern) => Pattern = (pattern) => pattern,
  ) => {
    let fixing = read;

    return new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => (fixing.state === 'fixing' ? [fixing] : []),
        afterEndedSearches: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async (since) =>
          (fixing.fixingSince ?? fixing.surfacedAt ?? since) > since &&
          (fixing.state === 'resolved' || fixing.cameBackAfter !== null) &&
          corrections.some(({ revert }) => revert)
            ? [fixing]
            : [],
        waitingAfterReverts: async () =>
          fixing.fixRevert === null ? [] : [fixing],
        closedInTasks: async () => [],
        fixedIn: async (taskId) =>
          fixing.fixedIn?.equals(taskId) ? fixing : null,
        revertedIn: async () => (fixing.fixRevert === null ? [] : [fixing]),
        cameBackAfter: async (taskId) =>
          fixing.cameBackAfter?.equals(taskId) ? [fixing] : [],
        allClosedIn: async () => [],
        lock: async () => {
          fixing = meanwhile(fixing);
        },
        allFixedIn: async (taskId) =>
          fixing.fixedIn?.equals(taskId) ? [fixing] : [],
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({
        ofTask: async (taskId) =>
          corrections.filter((each) => each.taskId.equals(taskId)),
      }),
      partial<RecordCorrections>({
        decided: async () => {},
      }),
      partial<WorkPort>({
        taskWithPullRequest: async () => TaskId.of(`fix_${fixing.id.value}`),
        task: async (id) => ({
          id,
          workspaceId: fixing.workspaceId,
          teamId: fixing.teamId,
          lineId: fixing.lineId,
          title: 'Fix it',
          finishedAt: null,
          pullRequests: pullRequests.map((each) => ({
            url: each.url,
            merged: each.mergedAt !== null,
            closed: each.mergedAt !== null,
          })),
        }),
        mergedPullRequests: async (taskIds) =>
          pullRequests.flatMap(({ url, mergedAt }) =>
            mergedAt
              ? taskIds.map((taskId) => ({ taskId, url, mergedAt }))
              : [],
          ),
      }),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({
        configFilesOf,
        read: async () => ({
          before: {
            agentFingerprint: 'before',
            config: { prompt: 'prompt', skills: [], settings: 'settings' },
          },
          since: unmovedAt.map((beganAt) => ({
            beganAt,
            agentFingerprint: 'before',
            config: { prompt: 'prompt', skills: [], settings: 'settings' },
          })),
        }),
      }),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(now).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => madeAt }),
    );
  };

  it('sends a pattern back to the team, with the reason, once a person reverts the merged fix of its task', async () => {
    const saved: Pattern[] = [];
    const fixing = aFixingPattern('pattern_reverted', FIXED_AT);

    await followingReverts(fixing, [], saved).reverted({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: 'https://github.com/acme/api/pull/155',
      revertedBy: REVERT,
      reason: BECAUSE,
      recordedAt: FIXED_AT,
    });

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_reverted', 'surfaced'],
    ]);
    expect(saved[0]?.fixRevert).toEqual({
      at: REVERTED_AT,
      madeAt: REVERTED_AT,
      by: PullRequestUrl.of(REVERT),
      reason: BECAUSE,
      fix: PullRequestUrl.of('https://github.com/acme/api/pull/155'),
    });
    expect(saved[0]?.history).toMatchObject({ merged: 0, closed: 1 });
  });

  // Null for a revert recorded before Spotlight kept what it undid.
  const revertRecorded = (
    at: Date,
    reverted: PullRequestUrl | null = null,
    by = REVERT,
  ) =>
    Correction.rehydrate({
      id: CorrectionId.of('corr_revert'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_build'),
      taskId: TaskId.of('fix_pattern_old'),
      runId: RunId.of('run_1'),
      source: 'revert',
      key: revertKeyOf(PullRequestUrl.of(by)),
      text: revertTextOf({ by: PullRequestUrl.of(by), reason: null }),
      reverted,
      place: null,
      pair: null,
      reviewedHead: null,
      notePosition: null,
      author: null,
      at,
      classification: null,
      outside: null,
      retraction: null,
      restoration: null,
      version: 1,
    });

  it('finds on its sweep a fix reverted before Spotlight followed reverts through, by the revert its corrections recorded', async () => {
    const saved: Pattern[] = [];
    const fixing = aFixingPattern('pattern_old', FIXED_AT);

    await followingReverts(
      fixing,
      [revertRecorded(FIXED_AT)],
      saved,
    ).processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_old', 'surfaced'],
    ]);
    expect(saved[0]?.fixRevert).toMatchObject({
      by: PullRequestUrl.of(REVERT),
      reason: null,
      fix: null,
    });
  });

  it('finds on its sweep that the fix of a resolved pattern was reverted, when that was never followed', async () => {
    const saved: Pattern[] = [];
    const resolved = aFixingPattern('pattern_old', FIXED_AT).quiet(LATER);

    await followingReverts(
      resolved,
      [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
      saved,
    ).processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_old', 'surfaced'],
    ]);
    expect(saved[0]?.fixRevert).toMatchObject({
      by: PullRequestUrl.of(REVERT),
    });
  });

  it('names the revert of a fix after which the pattern had come back already, by the event or its sweep', async () => {
    const byEvent: Pattern[] = [];
    const bySweep: Pattern[] = [];
    const later: Pattern[] = [];
    const cameBackAt = (at: Date) =>
      aFixingPattern('pattern_old', FIXED_AT).joined(
        {
          correctionId: CorrectionId.of('corr_broke'),
          taskId: TaskId.of('fix_pattern_old'),
          stationId: StationId.of('station_build'),
          at,
          by: 'person',
          revert: false,
        },
        true,
      );
    const recorded = [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))];
    const before = new Date(REVERTED_AT.getTime() - 1);
    let asked = 0;
    const counted = async () => {
      asked += 1;
      return [];
    };

    await followingReverts(cameBackAt(before), [], byEvent).reverted(heard);
    await followingReverts(cameBackAt(before), recorded, bySweep).processDue();
    // It came back after the fix that landed again.
    await followingReverts(
      cameBackAt(new Date(LANDED_AT.getTime() + 1)),
      recorded,
      later,
      LANDED_AGAIN,
      counted,
    ).processDue();

    for (const [pattern] of [byEvent, bySweep]) {
      expect(pattern.state).toBe('surfaced');
      expect(pattern.fixRevert?.by).toEqual(PullRequestUrl.of(REVERT));
      expect(pattern.history).toMatchObject({ merged: 0, closed: 1 });
    }
    expect(later).toEqual([]);
    expect(asked).toBe(0);
  });

  it('keeps the same revert, with the fix it undid, whether its sweep or the event is first', async () => {
    const swept: Pattern[] = [];
    const heard: Pattern[] = [];
    const fixing = aFixingPattern('pattern_old', FIXED_AT);

    await followingReverts(
      fixing,
      [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
      swept,
    ).processDue();
    await followingReverts(fixing, [], heard).reverted({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: FIX,
      revertedBy: REVERT,
      reason: null,
      recordedAt: FIXED_AT,
    });

    expect(swept[0]?.fixRevert).toMatchObject({ fix: PullRequestUrl.of(FIX) });
    expect(swept[0]?.fixRevert).toEqual(heard[0]?.fixRevert);
  });

  const LANDED_AT = new Date(REVERTED_AT.getTime() + 60 * 60_000);
  const LANDED_AGAIN = [
    { url: FIX, mergedAt: FIXED_AT },
    { url: 'https://github.com/acme/api/pull/170', mergedAt: LANDED_AT },
  ];
  const heard = {
    workspaceId: WorkspaceId.of('ws_1'),
    pullRequest: FIX,
    revertedBy: REVERT,
    reason: BECAUSE,
    recordedAt: new Date(LANDED_AT.getTime() + 60_000),
  };
  const sentBack = () =>
    aFixingPattern('pattern_old', FIXED_AT).fixReverted(
      {
        by: PullRequestUrl.of(REVERT),
        reason: BECAUSE,
        fix: PullRequestUrl.of(FIX),
        madeAt: REVERTED_AT,
      },
      new Date(REVERTED_AT.getTime() + 60_000),
    );

  it('leaves a fix that landed again fixing on its sweep and at a late or repeated event: the revert was of an earlier one', async () => {
    const saved: Pattern[] = [];
    const landed = aFixingPattern('pattern_old', LANDED_AT);
    const following = followingReverts(
      landed,
      [revertRecorded(FIXED_AT)],
      saved,
      LANDED_AGAIN,
    );

    await following.processDue();
    await following.reverted(heard);
    await following.reverted(heard);

    expect(saved).toEqual([]);
  });

  it('checks the fix that landed again from its merge, once it hears the revert only after it, by the event or its sweep', async () => {
    const byEvent: Pattern[] = [];
    const bySweep: Pattern[] = [];
    const fixing = aFixingPattern('pattern_old', FIXED_AT);
    fixing.pullEvents();

    await followingReverts(fixing, [], byEvent, LANDED_AGAIN).reverted(heard);
    await followingReverts(
      fixing,
      [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
      bySweep,
      LANDED_AGAIN,
    ).processDue();

    for (const [pattern, ...more] of [byEvent, bySweep]) {
      expect(more).toEqual([]);
      expect(pattern.state).toBe('fixing');
      expect(pattern.fixingSince).toEqual(LANDED_AT);
      expect(pattern.history).toMatchObject({ merged: 1, closed: 0 });
      expect(pattern.pullEvents()).toEqual([]);
    }
  });

  const AFTER_LANDING = new Date(LANDED_AT.getTime() + 60_000);
  const landedAndCameBack = () =>
    aFixingPattern('pattern_old', LANDED_AT).joined(
      {
        correctionId: CorrectionId.of('corr_broke'),
        taskId: TaskId.of('another_task'),
        stationId: StationId.of('station_build'),
        at: AFTER_LANDING,
        by: 'person',
        revert: false,
      },
      true,
    );

  it.each([
    {
      it: 'resolved',
      pattern: () => aFixingPattern('pattern_old', LANDED_AT).quiet(LATER),
    },
    { it: 'came back after it', pattern: landedAndCameBack },
    {
      it: 'is still being checked',
      pattern: () => aFixingPattern('pattern_old', LANDED_AT),
    },
  ])(
    'never names a revert older than the fix on its sweep once nothing says any more when it was made, when the pattern $it',
    async ({ pattern }) => {
      const saved: Pattern[] = [];

      await followingReverts(
        pattern(),
        [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
        saved,
        LANDED_AGAIN,
        undefined,
        new Map(),
      ).processDue();

      expect(saved).toEqual([]);
    },
  );

  it.each([
    { after: 'is found 179 days after the fix', days: 179, found: 1 },
    {
      after: 'is asked for no more 201 days after the fix',
      days: 201,
      found: 0,
    },
  ])('a revert that was never followed $after', async ({ days, found }) => {
    const saved: Pattern[] = [];
    const now = new Date(FIXED_AT.getTime() + days * 24 * 60 * 60_000);

    await followingReverts(
      aFixingPattern('pattern_old', FIXED_AT).quiet(LATER),
      [revertRecorded(now, PullRequestUrl.of(FIX))],
      saved,
      undefined,
      undefined,
      new Map([[REVERT, now]]),
      () => now,
    ).processDue();

    expect(saved.filter((each) => each.fixRevert !== null)).toHaveLength(found);
  });

  it('does not name an older revert again once nothing says any more when that was made, while the pattern waits because of a later one', async () => {
    const saved: Pattern[] = [];
    const later = aFixingPattern('pattern_old', LANDED_AT).fixReverted(
      {
        by: PullRequestUrl.of('https://github.com/acme/api/pull/171'),
        reason: BECAUSE,
        fix: PullRequestUrl.of('https://github.com/acme/api/pull/170'),
        madeAt: AFTER_LANDING,
      },
      AFTER_LANDING,
    );

    await followingReverts(
      later,
      [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
      saved,
      LANDED_AGAIN,
      undefined,
      new Map(),
    ).processDue();

    expect(saved).toEqual([]);
  });

  it('does not name a revert that the team took back, and names the one before it', async () => {
    const saved: Pattern[] = [];
    const takenBack = 'https://github.com/acme/api/pull/163';
    const recorded = [
      revertRecorded(FIXED_AT, PullRequestUrl.of(FIX)),
      revertRecorded(FIXED_AT, PullRequestUrl.of(FIX), takenBack).retractedBy(
        null,
        LATER,
      ),
    ];
    const times = new Map([
      [REVERT, REVERTED_AT],
      [takenBack, new Date(REVERTED_AT.getTime() + 60_000)],
    ]);
    const following = (corrections: readonly Correction[]) =>
      followingReverts(
        aFixingPattern('pattern_old', FIXED_AT).quiet(LATER),
        corrections,
        saved,
        undefined,
        undefined,
        times,
      );

    await following(recorded).processDue();
    await following(recorded.slice(1)).processDue();

    expect(saved.map((each) => each.fixRevert?.by?.value)).toEqual([REVERT]);
  });

  it('says once why a pattern waits, also when nothing says any more when that revert was made', async () => {
    const saved: Pattern[] = [];

    await followingReverts(
      sentBack(),
      [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
      saved,
      undefined,
      undefined,
      new Map(),
    ).processDue();

    expect(saved).toEqual([]);
  });

  it('leaves a pattern that came back after the later fix as it is while its task has another pull request open or merges one, by the event and its sweep', async () => {
    const saved: Pattern[] = [];

    for (const mergedAt of [null, new Date(AFTER_LANDING.getTime() + 60_000)]) {
      const following = followingReverts(
        landedAndCameBack(),
        [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
        saved,
        [
          ...LANDED_AGAIN,
          { url: 'https://github.com/acme/api/pull/180', mergedAt },
        ],
      );

      await following.processDue();
      await following.reverted(heard);
    }

    expect(saved).toEqual([]);
  });

  it('takes a pattern back from the team once its task lands the reverted fix again, by the event or its sweep', async () => {
    const byEvent: Pattern[] = [];
    const bySweep: Pattern[] = [];

    await followingReverts(sentBack(), [], byEvent, LANDED_AGAIN).closed({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: 'https://github.com/acme/api/pull/170',
      merged: true,
      closedAt: LANDED_AT,
      recordedAt: LANDED_AT,
    });
    await followingReverts(sentBack(), [], bySweep, LANDED_AGAIN).processDue();

    for (const [pattern] of [byEvent, bySweep]) {
      expect(pattern.state).toBe('fixing');
      expect(pattern.fixedIn).toEqual(TaskId.of('fix_pattern_old'));
      expect(pattern.fixingSince).toEqual(LANDED_AT);
    }
  });

  it('reads the files again when the fix was reverted after it read them, as those were not of the fix that landed again', async () => {
    const saved: Pattern[] = [];
    let isReverted = false;
    const following = followingReverts(
      aFixingPattern('pattern_old', FIXED_AT),
      [],
      saved,
      LANDED_AGAIN,
      async () => ['line/prompt.md'],
      undefined,
      undefined,
      undefined,
      (pattern) => {
        const next = isReverted ? pattern : sentBack();
        isReverted = true;
        return next;
      },
    );
    const landed = {
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: 'https://github.com/acme/api/pull/170',
      merged: true,
      closedAt: LANDED_AT,
      recordedAt: LANDED_AT,
    };

    await expect(following.closed(landed)).rejects.toBeInstanceOf(
      PatternVersionConflictError,
    );
    expect(saved).toEqual([]);

    await following.closed(landed);

    expect(
      saved.map(({ state, configFix }) => [state, configFix?.files]),
    ).toEqual([['fixing', ['line/prompt.md']]]);
  });

  it('leaves to the team, on its sweep, a pattern sent back before Spotlight kept when its fix was reverted, and takes it back at a merge it hears of', async () => {
    const swept: Pattern[] = [];
    const heardOf: Pattern[] = [];
    const before = aFixingPattern('pattern_old', FIXED_AT).fixReverted(
      {
        by: PullRequestUrl.of(REVERT),
        reason: null,
        fix: PullRequestUrl.of(FIX),
      },
      REVERTED_AT,
    );

    await followingReverts(before, [], swept, LANDED_AGAIN).processDue();
    await followingReverts(before, [], heardOf, LANDED_AGAIN).closed({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: 'https://github.com/acme/api/pull/170',
      merged: true,
      closedAt: LANDED_AT,
      recordedAt: LANDED_AT,
    });

    expect(swept).toEqual([]);
    expect(heardOf.map((each) => each.state)).toEqual(['fixing']);
  });

  it('reads the config files of the fix that landed again, not those of the reverted one, though no correction records its revert yet', async () => {
    const read: (readonly string[])[] = [];
    const configFilesOf: StationConfigChecks['configFilesOf'] = async (
      _pattern,
      merged,
    ) => {
      read.push(merged);
      return [];
    };
    const landedIn = [['https://github.com/acme/api/pull/170']];

    await followingReverts(
      aFixingPattern('pattern_old', FIXED_AT),
      [],
      [],
      LANDED_AGAIN,
      configFilesOf,
    ).reverted(heard);
    expect(read.splice(0)).toEqual(landedIn);

    await followingReverts(
      sentBack(),
      [],
      [],
      LANDED_AGAIN,
      configFilesOf,
    ).processDue();
    expect(read.splice(0)).toEqual(landedIn);
  });

  describe('the files of a fix that landed again while GitHub does not send them', () => {
    const DAY_MS = 24 * 60 * 60_000;
    const checked = () =>
      aFiledPattern('pattern_old', FIXED_AT).merged(LANDED_AT, ['line.md']);
    const unanswered = () => {
      const givingUp: boolean[] = [];
      const configFilesOf: StationConfigChecks['configFilesOf'] = async (
        _pattern,
        _merged,
        givesUp,
      ) => {
        givingUp.push(givesUp);

        if (!givesUp) {
          throw new Error('GitHub does not answer');
        }

        return null;
      };

      return { givingUp, configFilesOf };
    };
    const following = (
      pattern: Pattern,
      saved: Pattern[],
      configFilesOf: StationConfigChecks['configFilesOf'],
      now: () => Date,
    ) =>
      followingReverts(
        pattern,
        [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
        saved,
        LANDED_AGAIN,
        configFilesOf,
        undefined,
        now,
      );

    it('keeps the files it checks when the revert is heard and the outbox has retried enough', async () => {
      const { givingUp, configFilesOf } = unanswered();
      const saved: Pattern[] = [];
      let now = new Date(heard.recordedAt.getTime() + 60_000);
      const service = following(checked(), saved, configFilesOf, () => now);

      await expect(service.reverted(heard)).rejects.toThrow(
        'GitHub does not answer',
      );
      now = new Date(heard.recordedAt.getTime() + 3 * 60_000);
      await service.reverted(heard);

      expect(givingUp).toEqual([false, true]);
      expect(saved).toEqual([]);
    });

    it('checks the new fix by the files it kept when the sweep hears the revert a day late', async () => {
      const { configFilesOf } = unanswered();
      const saved: Pattern[] = [];

      await followingReverts(
        aFiledPattern('pattern_old', FIXED_AT).merged(FIXED_AT, ['line.md']),
        [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
        saved,
        LANDED_AGAIN,
        configFilesOf,
        undefined,
        () => new Date(LANDED_AT.getTime() + DAY_MS),
      ).processDue();

      expect(saved[0]?.state).toBe('fixing');
      expect(saved[0]?.configFix).toMatchObject({
        mergedAt: LANDED_AT,
        files: ['line.md'],
      });
    });

    const TAKEN_BY = new Date(
      LANDED_AT.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS,
    );
    const withUnmovedRuns = (
      saved: Pattern[],
      configFilesOf: StationConfigChecks['configFilesOf'],
      now: () => Date,
      shownAt = TAKEN_BY,
    ) =>
      followingReverts(
        checked(),
        [revertRecorded(FIXED_AT, PullRequestUrl.of(FIX))],
        saved,
        LANDED_AGAIN,
        configFilesOf,
        undefined,
        now,
        [shownAt],
      );

    it('reads the files once more before it says that the station did not take the fix, as they may be of the reverted one', async () => {
      const read: (readonly string[])[] = [];
      const saved: Pattern[] = [];

      await withUnmovedRuns(
        saved,
        async (_pattern, merged) => {
          read.push(merged);
          return [];
        },
        () => TAKEN_BY,
      ).processDue();

      expect(read).toEqual([['https://github.com/acme/api/pull/170']]);
      expect(saved.map((each) => [each.state, each.configFix])).toEqual([
        ['fixing', null],
      ]);
    });

    it.each([
      ['as soon as the station had its time', 0],
      ['only two days after that', 2],
    ])(
      'waits for these files for a day at most, then goes by the ones it has, when a run shows the old config %s',
      async (_when, days) => {
        const { givingUp, configFilesOf } = unanswered();
        const saved: Pattern[] = [];
        const shownAt = new Date(TAKEN_BY.getTime() + days * DAY_MS);
        let now = shownAt;
        const service = withUnmovedRuns(
          saved,
          configFilesOf,
          () => now,
          shownAt,
        );

        for (let hours = 0; hours < 24; hours += 1) {
          now = new Date(shownAt.getTime() + hours * 60 * 60_000);
          await service.processDue();
        }

        expect(saved).toEqual([]);

        now = new Date(shownAt.getTime() + DAY_MS);
        await service.processDue();

        expect(saved.map((each) => each.state)).toEqual(['surfaced']);
        expect(givingUp).toHaveLength(25);
      },
    );

    it('asks GitHub on its sweeps for a day after the merge, and no longer', async () => {
      const reads: Date[] = [];
      const saved: Pattern[] = [];
      let now = LANDED_AT;
      const service = following(
        checked(),
        saved,
        async () => {
          reads.push(now);
          return ['line.md'];
        },
        () => now,
      );

      for (let hours = 1; hours <= 72; hours += 1) {
        now = new Date(LANDED_AT.getTime() + hours * 60 * 60_000);
        await service.processDue();
      }

      expect(reads).toHaveLength(23);
      expect(saved).toEqual([]);
    });
  });

  const followingCompletions = (
    filed: Pattern,
    completed: CompletedTask | null,
    appliedAt: Date | null,
    saved: Pattern[],
  ) => {
    const asked: { after: Date; upTo: Date }[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => [],
        afterEndedSearches: async () => [],
        filedToTasks: async () => [filed],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
        fixedIn: async (taskId) =>
          filed.fixedIn?.equals(taskId) ? filed : null,
        revertedIn: async () => [],
        cameBackAfter: async () => [],
        allClosedIn: async () => [],
        lock: async () => {},
        allFixedIn: async (taskId) =>
          filed.fixedIn?.equals(taskId) ? [filed] : [],
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({ completedTask: async () => completed }),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({
        appliedBetween: async (_pattern, after, upTo) => {
          asked.push({ after, upTo });
          return appliedAt;
        },
      }),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => LATER, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    return { following, asked };
  };

  it('watches a pattern once its task completed without a pull request, checking the config a person applied since filing', async () => {
    const saved: Pattern[] = [];
    const filed = aFiledPattern('pattern_by_hand', FIXED_AT);
    const { following, asked } = followingCompletions(
      filed,
      { openedAt: FIXED_AT, completedAt: COMPLETED_AT, pullRequests: [] },
      new Date(FIXED_AT.getTime() + 60_000),
      saved,
    );

    await following.taskCompleted(filed.fixedIn ?? TaskId.of('none'));

    expect(asked).toEqual([{ after: FIXED_AT, upTo: COMPLETED_AT }]);
    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_by_hand', 'fixing'],
    ]);
    expect(saved[0]?.configFix?.mergedAt).toEqual(
      new Date(FIXED_AT.getTime() + 60_000),
    );
  });

  const followingHandBacks = (
    filed: Pattern,
    pullRequests: CompletedTask['pullRequests'],
    saved: Pattern[],
    awaited: AwaitedHandBack | null = null,
  ) =>
    new FollowThrough(
      partial<PatternRepository>({
        fixedIn: async (taskId) => {
          const current = saved[saved.length - 1] ?? filed;

          return current.fixedIn?.equals(taskId) ? current : null;
        },
        revertedIn: async () => [],
        cameBackAfter: async () => [],
        allClosedIn: async () => [],
        lock: async () => {},
        allFixedIn: async (taskId) => {
          const current = saved[saved.length - 1] ?? filed;

          return current.fixedIn?.equals(taskId) ? [current] : [];
        },
        filedToTasks: async () => [filed],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => [],
        afterEndedSearches: async () => [],
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({
        completedTask: async () => null,
        handBackAwaited: async () => awaited,
        task: async (taskId) => ({
          id: taskId,
          workspaceId: filed.workspaceId,
          teamId: filed.teamId,
          lineId: filed.lineId,
          title: 'Fix it',
          finishedAt: null,
          pullRequests,
        }),
      }),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({}),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => LATER, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

  it('watches a pattern whose agent handed its task back as already fixed, freeing its slot (DOP-9)', async () => {
    const saved: Pattern[] = [];
    const filed = aFiledPattern('pattern_fixed', FIXED_AT);
    const taskId = filed.fixedIn ?? TaskId.of('none');

    await followingHandBacks(filed, [], saved).handedBack({
      taskId,
      suggest: 'done',
      note: 'Fixed already by #172.',
    });

    expect(saved.map((each) => [each.state, each.holdsSlot])).toEqual([
      ['fixing', false],
    ]);
    expect(saved[0]?.fixingSince).toEqual(LATER);
  });

  it('gives a pattern back to the team with the agent’s reason when its cause is elsewhere, and does not file it again by itself (DOP-9)', async () => {
    const saved: Pattern[] = [];
    const filed = aFiledPattern('pattern_elsewhere', FIXED_AT);
    const taskId = filed.fixedIn ?? TaskId.of('none');

    await followingHandBacks(filed, [], saved).handedBack({
      taskId,
      suggest: 'elsewhere',
      note: 'The cause is the prompt of Code Review.',
    });

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      state: 'surfaced',
      holdsSlot: false,
      filesAutomatically: false,
      handBack: {
        at: LATER,
        taskId,
        reason: 'The cause is the prompt of Code Review.',
      },
    });
  });

  it('takes a pattern to a station search when its agent finds the cause in the station config (DOP-26, DOP-27)', async () => {
    const saved: Pattern[] = [];
    const filed = aFiledPattern('pattern_config_cause', FIXED_AT);
    const taskId = filed.fixedIn ?? TaskId.of('none');
    const note =
      'Station config: drop "run npm test three times" from the Implementation prompt.';

    await followingHandBacks(filed, [], saved).handedBack({
      taskId,
      suggest: 'elsewhere',
      note,
    });

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      type: 'station',
      state: 'surfaced',
      holdsSlot: false,
      handBack: { taskId, reason: note },
    });
    expect(saved[0]?.searchesAutomatically(LATER)).toBe(true);
  });

  it('keeps the slot of a task handed to a person with a question, or with a pull request', async () => {
    const saved: Pattern[] = [];
    const filed = aFiledPattern('pattern_asking', FIXED_AT);
    const taskId = filed.fixedIn ?? TaskId.of('none');

    await followingHandBacks(filed, [], saved).handedBack({
      taskId,
      suggest: null,
      note: 'Which retry limit do you want?',
    });
    await followingHandBacks(
      filed,
      [
        {
          url: 'https://github.com/acme/api/pull/7',
          merged: false,
          closed: false,
        },
      ],
      saved,
    ).handedBack({ taskId, suggest: 'done', note: 'Done.' });

    expect(saved).toEqual([]);
  });

  describe('a task its agent put to a person with a suggestion (DOP-37)', () => {
    const CONFIG_NOTE =
      'No code change. Cause is the Implementation station prompt: line 20 tells the agent to run `npm test` three times in a row.';

    it('takes the pattern to a station search once the task waits for the person, and only once', async () => {
      const saved: Pattern[] = [];
      const filed = aFiledPattern('pattern_awaited_elsewhere', FIXED_AT);
      const taskId = filed.fixedIn ?? TaskId.of('none');
      const following = followingHandBacks(filed, [], saved, {
        suggest: 'elsewhere',
        note: CONFIG_NOTE,
      });

      await following.turnAwaited(taskId);
      await following.turnAwaited(taskId);

      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        type: 'station',
        state: 'surfaced',
        holdsSlot: false,
        handBack: { taskId, reason: CONFIG_NOTE },
      });
      expect(saved[0]?.searchesAutomatically(LATER)).toBe(true);
    });

    it('watches the pattern as fixed once the task waits for the person, and only once', async () => {
      const saved: Pattern[] = [];
      const filed = aFiledPattern('pattern_awaited_done', FIXED_AT);
      const taskId = filed.fixedIn ?? TaskId.of('none');
      const following = followingHandBacks(filed, [], saved, {
        suggest: 'done',
        note: 'Fixed in the station check config, per the person.',
      });

      await following.turnAwaited(taskId);
      await following.turnAwaited(taskId);

      expect(saved.map((each) => [each.state, each.holdsSlot])).toEqual([
        ['fixing', false],
      ]);
      expect(saved[0]?.fixingSince).toEqual(LATER);
    });

    it('leaves the pattern filed when the agent suggested nothing', async () => {
      const saved: Pattern[] = [];
      const filed = aFiledPattern('pattern_awaited_question', FIXED_AT);

      await followingHandBacks(filed, [], saved, null).turnAwaited(
        filed.fixedIn ?? TaskId.of('none'),
      );

      expect(saved).toEqual([]);
    });

    it('catches up on its sweep a task that waits with a suggestion nothing applied, as ones from before this release', async () => {
      const saved: Pattern[] = [];
      const filed = aFiledPattern('pattern_awaited_stuck', FIXED_AT);

      await followingHandBacks(filed, [], saved, {
        suggest: 'elsewhere',
        note: CONFIG_NOTE,
      }).processDue();

      expect(
        saved.map((each) => [each.id.value, each.state, each.type]),
      ).toEqual([['pattern_awaited_stuck', 'surfaced', 'station']]);
    });
  });

  it('leaves a pattern filed while its task is open or has a pull request', async () => {
    const saved: Pattern[] = [];
    const filed = aFiledPattern('pattern_open', FIXED_AT);
    const taskId = filed.fixedIn ?? TaskId.of('none');

    await followingCompletions(
      filed,
      null,
      null,
      saved,
    ).following.taskCompleted(taskId);
    await followingCompletions(
      filed,
      {
        openedAt: FIXED_AT,
        completedAt: COMPLETED_AT,
        pullRequests: [
          {
            url: 'https://github.com/acme/api/pull/7',
            merged: false,
            closed: false,
          },
        ],
      },
      null,
      saved,
    ).following.taskCompleted(taskId);

    expect(saved).toEqual([]);
  });

  it('frees on its sweep the slot of a pattern whose task completed while nothing heard it', async () => {
    const saved: Pattern[] = [];
    const { following } = followingCompletions(
      aFiledPattern('pattern_stuck', FIXED_AT),
      { openedAt: FIXED_AT, completedAt: COMPLETED_AT, pullRequests: [] },
      null,
      saved,
    );

    await following.processDue();

    expect(
      saved.map((each) => [each.id.value, each.state, each.holdsSlot]),
    ).toEqual([['pattern_stuck', 'fixing', false]]);
    expect(saved[0]?.configFix).toBeNull();
  });

  describe('a filed pattern whose task’s pull requests all ended unheard', () => {
    const MERGED_AT = new Date(FIXED_AT.getTime() + 60 * 60 * 1000);
    const CLOSED = { merged: false, closed: true };
    const MERGED = { merged: true, closed: true };
    const OPEN = { merged: false, closed: false };

    const sweeping = (
      ends: readonly { merged: boolean; closed: boolean }[],
      hoursSinceMerge = 1,
      configFiles: readonly string[] | Error = [],
      filed = aFiledPattern('pattern_missed', FIXED_AT),
      conflict: Error | null = null,
    ) => {
      const { apart, logged, warned } = entriesApart(() => MERGED_AT);
      const pullRequests = ends.map((each, at) => ({
        url: `https://github.com/acme/api/pull/${at + 1}`,
        ...each,
      }));
      const saved: Pattern[] = [];
      const decided: string[] = [];
      const following = new FollowThrough(
        partial<PatternRepository>({
          filedToTasks: async () => (filed.state === 'filed' ? [filed] : []),
          fixedInRevertedTasks: async () => [],
          waitingAfterReverts: async () => [],
          closedInTasks: async () => (filed.closedTask ? [filed] : []),
          followingSearches: async () => [],
          resolvedBySearch: async () => [],
          awaitingChangeVerdict: async () => [],
          fixing: async () => [],
          afterEndedSearches: async () => [],
          save: async (pattern) => {
            saved.push(pattern);
          },
        }),
        partial<CorrectionRepository>({}),
        partial<RecordCorrections>({
          decided: async (taskId) => {
            if (conflict) {
              throw conflict;
            }
            decided.push(taskId.value);
          },
        }),
        partial<WorkPort>({
          completedTask: async () => null,
          handBackAwaited: async () => null,
          task: async (taskId) => ({
            id: taskId,
            workspaceId: filed.workspaceId,
            teamId: filed.teamId,
            lineId: filed.lineId,
            title: 'Fix it',
            finishedAt: null,
            pullRequests,
          }),
          mergedPullRequests: async (taskIds) =>
            taskIds.flatMap((taskId) =>
              pullRequests
                .filter((each) => each.merged)
                .map(({ url }) => ({ taskId, url, mergedAt: MERGED_AT })),
            ),
        }),
        partial<RoutesPort>({}),
        partial<StationConfigChecks>({
          configFilesOf: async (_pattern, _merged, givesUp) => {
            if (configFiles instanceof Error) {
              if (!givesUp) {
                throw configFiles;
              }

              return null;
            }

            return configFiles;
          },
        }),
        NO_LINES,
        partial<PatternFiling>({}),
        partial<RunCountsPort>({}),
        outcomesFake,
        partial<PatternSignals>({}),
        {
          now: () =>
            new Date(MERGED_AT.getTime() + hoursSinceMerge * 60 * 60 * 1000),
          sleep: async () => {},
        },
        { inTransaction: (work) => work() },
        quietLogger,
        apart,
        partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
      );

      return { following, saved, decided, logged, warned };
    };

    it('follows on its sweep a fix whose every pull request ended while each end was heard too early', async () => {
      const ended = async (
        ...ends: readonly { merged: boolean; closed: boolean }[]
      ) => {
        const { following, saved } = sweeping(ends);

        await following.processDue();

        return saved.map((each) => [each.state, each.holdsSlot]);
      };

      expect(await ended(MERGED, CLOSED)).toEqual([['fixing', false]]);
      expect(await ended(CLOSED)).toEqual([['dismissed', false]]);
      expect(await ended(MERGED, OPEN)).toEqual([]);
    });

    it('takes it for no failure when another writer changed the grouping of the task first', async () => {
      const { following, saved, logged, warned } = sweeping(
        [MERGED],
        1,
        [],
        aFiledPattern('pattern_missed', FIXED_AT),
        new TaskGroupingVersionConflictError(),
      );

      await following.processDue();

      expect([...saved, ...logged, ...warned]).toEqual([]);
    });

    it('checks the config of a fix it follows weeks late against the runs before its merge', async () => {
      const { following, saved } = sweeping([MERGED], 24 * 14, ['delivery.tf']);

      await following.processDue();

      expect(saved.map((each) => each.fixingSince)).toEqual([MERGED_AT]);
      expect(saved.map((each) => each.configFix?.mergedAt)).toEqual([
        MERGED_AT,
      ]);
    });

    it('asks GitHub for the files of the fix for a day after its merge, then follows it without them', async () => {
      const gone = new Error('GitHub no longer has the repository');
      const early = sweeping([MERGED], 23, gone);
      const late = sweeping([MERGED], 24, gone);

      await early.following.processDue();
      await late.following.processDue();

      expect(early.saved).toEqual([]);
      expect(late.saved.map((each) => [each.state, each.configFix])).toEqual([
        ['fixing', null],
      ]);
    });

    it('follows on its sweep the late merge of a fix for which Spotlight dismissed the pattern', async () => {
      const dismissed = aFiledPattern('pattern_missed', FIXED_AT).followed(
        [CLOSED],
        FIXED_AT,
      );
      const merged = sweeping([CLOSED, MERGED], 1, [], dismissed);
      const open = sweeping([CLOSED, OPEN], 1, [], dismissed);

      await merged.following.processDue();
      await open.following.processDue();

      expect(
        merged.saved.map((each) => [each.state, each.fixingSince]),
      ).toEqual([['fixing', MERGED_AT]]);
      expect(open.saved).toEqual([]);
    });

    it('has the corrections of the task grouped, as when the end is heard', async () => {
      const ended = sweeping([MERGED]);
      const open = sweeping([MERGED, OPEN]);

      await ended.following.processDue();
      await open.following.processDue();

      expect(ended.decided).toEqual(['fix_pattern_missed']);
      expect(open.decided).toEqual([]);
    });
  });

  it('keeps sweeping fixing patterns and other filed ones when reading one completed task fails', async () => {
    const saved: Pattern[] = [];
    const { apart, logged } = entriesApart(() => LATER);
    const broken = aFiledPattern('pattern_broken', FIXED_AT);
    const stuck = aFiledPattern('pattern_stuck', FIXED_AT);
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => [aFixingPattern('pattern_quiet', FIXED_AT)],
        afterEndedSearches: async () => [],
        filedToTasks: async () => [broken, stuck],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({
        completedTask: async (taskId) => {
          if (broken.fixedIn?.equals(taskId)) {
            throw new Error('the task could not be read');
          }
          return {
            openedAt: FIXED_AT,
            completedAt: COMPLETED_AT,
            pullRequests: [],
          };
        },
      }),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({ appliedBetween: async () => null }),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => LATER, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_quiet', 'resolved'],
      ['pattern_stuck', 'fixing'],
    ]);
    expect(logged).toMatchObject([{ patternId: 'pattern_broken' }]);
  });

  const lineFiling = (id: string, files: boolean): MaintainedLine => ({
    id: LineId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    name: id,
    repositories: [],
    enabled: true,
    files,
    searches: false,
    maxOpen: 2,
    searchMaxOpen: 1,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
    station: null,
    stations: [],
    source: null,
  });

  it('fills on its sweep the free slots of each line that files patterns itself, past a line it could not fill', async () => {
    const filled: string[] = [];
    const warned: unknown[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => [],
        afterEndedSearches: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
      }),
      partial<CorrectionRepository>({}),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({}),
      partial<LinesPort>({
        all: async () => [
          lineFiling('line_broken', true),
          lineFiling('line_asks', false),
          lineFiling('line_lab', true),
        ],
      }),
      partial<PatternFiling>({
        refusalsAskedAgain: async () => {},
        fillSlots: async (lineId) => {
          if (lineId.value === 'line_broken') {
            throw new Error('the line could not be read');
          }
          filled.push(lineId.value);
        },
      }),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => LATER, sleep: async () => {} },
      { inTransaction: (work) => work() },
      partial<LoggerPort>({
        warn: (context) => {
          warned.push(context);
        },
      }),
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.processDue();
    await following.processDue();

    expect(filled).toEqual(['line_lab']);
    expect(warned).toHaveLength(1);
  });

  it('ends its sweep after the pattern it is at once the process stops, and fills no slots', async () => {
    const stopping = new AbortController();
    const asked: string[] = [];
    const filled: string[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => [
          aSearchedPattern('pattern_1', FIXED_AT),
          aSearchedPattern('pattern_2', FIXED_AT),
        ],
        afterEndedSearches: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        progress: async ({ patternId }) => {
          asked.push(patternId.value);
          stopping.abort();
          return { state: 'searching' };
        },
      }),
      partial<StationConfigChecks>({}),
      partial<LinesPort>({ all: async () => [lineFiling('line_lab', true)] }),
      partial<PatternFiling>({
        refusalsAskedAgain: async () => {},
        fillSlots: async (lineId) => {
          filled.push(lineId.value);
        },
      }),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => FIXED_AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.processDue(stopping.signal);

    expect([asked, filled]).toEqual([['pattern_1'], []]);
  });

  it('asks again on its first sweep after Spotlight starts for the searches each line’s stations refused, since its rules may decide otherwise now (R11-P3-27)', async () => {
    const asked: unknown[] = [];
    let now = LATER;
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => [],
        afterEndedSearches: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
      }),
      partial<CorrectionRepository>({}),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({}),
      partial<LinesPort>({
        all: async () => [
          lineFiling('line_asks', false),
          lineFiling('line_lab', true),
        ],
      }),
      partial<PatternFiling>({
        refusalsAskedAgain: async (at) => {
          asked.push(at);
        },
        fillSlots: async () => {},
      }),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => now, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.processDue();
    now = new Date(LATER.getTime() + 2 * 60 * 60 * 1000);
    await following.processDue();

    expect(asked).toEqual([{ lineId: LineId.of('line_lab'), stationId: null }]);
  });

  it('fills the slots on its sweep even when following the fixing patterns through failed', async () => {
    const filled: string[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => {
          throw new Error('the patterns could not be read');
        },
      }),
      partial<CorrectionRepository>({}),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({}),
      partial<LinesPort>({ all: async () => [lineFiling('line_lab', true)] }),
      partial<PatternFiling>({
        refusalsAskedAgain: async () => {},
        fillSlots: async (lineId) => {
          filled.push(lineId.value);
        },
      }),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => LATER, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await expect(following.processDue()).rejects.toThrow(
      'the patterns could not be read',
    );
    expect(filled).toEqual(['line_lab']);
  });

  it('asks a line again at its next sweep for the searches it refused when it could not ask before, and the other lines only once', async () => {
    const asked: string[] = [];
    let now = LATER;
    let failing = true;
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => [],
        afterEndedSearches: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
      }),
      partial<CorrectionRepository>({}),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({}),
      partial<LinesPort>({
        all: async () => [
          lineFiling('line_broken', true),
          lineFiling('line_lab', true),
        ],
      }),
      partial<PatternFiling>({
        refusalsAskedAgain: async (at) => {
          const line = 'lineId' in at ? at.lineId.value : '';

          if (failing && line === 'line_broken') {
            throw new Error('the line could not be read');
          }
          asked.push(line);
        },
        fillSlots: async () => {},
      }),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => now, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => now).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );
    const nextSweep = async () => {
      now = new Date(now.getTime() + 60 * 60 * 1000);
      await following.processDue();
    };

    await following.processDue();
    failing = false;
    await nextSweep();
    await nextSweep();

    expect(asked).toEqual(['line_lab', 'line_broken']);
  });

  it('sweeps again a minute after a sweep was cut short, and asks for the refused searches only once', async () => {
    const asked: unknown[] = [];
    const sweptAt: number[] = [];
    let seconds = 0;
    const now = () => new Date(LATER.getTime() + seconds * 1000);
    const following = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [],
        resolvedBySearch: async () => [],
        awaitingChangeVerdict: async () => [],
        fixing: async () => {
          sweptAt.push(seconds);
          if (seconds < 120) {
            throw new Error('the database is gone');
          }
          return [];
        },
        afterEndedSearches: async () => [],
        filedToTasks: async () => [],
        fixedInRevertedTasks: async () => [],
        waitingAfterReverts: async () => [],
        closedInTasks: async () => [],
      }),
      partial<CorrectionRepository>({}),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({}),
      partial<LinesPort>({ all: async () => [lineFiling('line_lab', true)] }),
      partial<PatternFiling>({
        refusalsAskedAgain: async (at) => {
          asked.push(at);
        },
        fillSlots: async () => {},
      }),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(now).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    for (; seconds <= 3_800; seconds += 2) {
      await following.processDue().catch(() => undefined);
    }

    expect(sweptAt).toEqual([0, 60, 180, 3_780]);
    expect(asked).toHaveLength(1);
  });

  describe('the config pull request of a pattern’s search (B2)', () => {
    const URL = PullRequestUrl.of('https://github.com/acme/config/pull/7');
    const MERGED_AT = new Date(FIXED_AT.getTime() + 60 * 60 * 1000);
    const merged = (
      revert: {
        by: PullRequestUrl | null;
        reason: string | null;
      } | null = null,
      appliedAt: Date | null = null,
    ): SearchProgress => ({
      state: 'proposed',
      pullRequest: {
        state: 'merged',
        url: URL,
        repository: 'acme/config',
        path: 'teams/core/delivery.tf',
        mergedAt: MERGED_AT,
        basedOn: null,
        fingerprint: 'config_fix',
        appliedAt,
        revert: revert && { at: MERGED_AT, ...revert },
      },
    });

    const following = (input: {
      patterns: readonly Pattern[];
      progress: SearchProgress | ((station: StationId) => SearchProgress);
      now?: Date;
      runs?: readonly number[];
      outcome?: StationOutcome;
      recurrences?: readonly (Recurrences & { readonly cut?: boolean })[];
    }) => {
      const saved: Pattern[] = [];
      const windows: unknown[] = [];
      const asked: ChangeOutcomeAsk[] = [];
      const counted: string[] = [];
      const service = new FollowThrough(
        partial<PatternRepository>({
          fixing: async () =>
            input.patterns.filter((each) => each.state === 'fixing'),
          afterEndedSearches: async () =>
            input.patterns.filter((each) => each.searchEnd !== null),
          filedToTasks: async () => [],
          fixedInRevertedTasks: async () => [],
          waitingAfterReverts: async () => [],
          closedInTasks: async () => [],
          lock: async () => {},
          followingSearches: async () => [...input.patterns],
          resolvedBySearch: async () =>
            input.patterns.filter((each) => each.state === 'resolved'),
          awaitingChangeVerdict: async () =>
            input.patterns.filter((each) => each.searchFix?.verdict === null),
          save: async (pattern) => {
            saved.push(pattern);
          },
        }),
        partial<CorrectionRepository>({
          ofTask: async () => [],
        }),
        partial<RecordCorrections>({}),
        partial<WorkPort>({}),
        partial<RoutesPort>({
          progress: async ({ stationId }) =>
            typeof input.progress === 'function'
              ? input.progress(stationId)
              : input.progress,
        }),
        partial<StationConfigChecks>({
          filesOfChange: async (_pattern, repository, path) =>
            repository === 'acme/config'
              ? [path.slice(path.lastIndexOf('/') + 1)]
              : null,
          read: async () => ({ before: null, since: [] }),
        }),
        NO_LINES,
        partial<PatternFiling>({}),
        partial<RunCountsPort>({
          atStation: async (station, read) => {
            counted.push(station.value);
            windows.push(...read);
            return input.runs ?? [];
          },
        }),
        partial<ChangeOutcomesPort>({
          atStation: async (ask) => {
            asked.push(ask);
            return input.outcome ?? { kind: 'measuring' };
          },
        }),
        partial<PatternSignals>({
          recurrencesAtStation: async (_place, _signal, read) => {
            windows.push(...read);
            return (
              input.recurrences ?? read.map(() => ({ count: 0, runs: 0 }))
            ).map((each) => ({ cut: false, ...each }));
          },
        }),
        { now: () => input.now ?? LATER, sleep: async () => {} },
        { inTransaction: (work) => work() },
        quietLogger,
        entriesApart(() => new Date()).apart,
        partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
      );

      return { service, saved, windows, asked, counted };
    };

    describe('a search whose pattern has most of its corrections at another station since (R8-22)', () => {
      const BUILD = StationId.of('station_build');
      const REVIEW = StationId.of('station_review');
      const movedToReview = (pattern: Pattern): Pattern =>
        Array.from({ length: pattern.members.length + 1 }, (_, nth) => ({
          ...memberOf(`moved_${nth}`, `task_moved_${nth}`, FIXED_AT),
          stationId: REVIEW,
        })).reduce((found, each) => found.joined(each, true), pattern);
      const kept = () =>
        movedToReview(aSearchedPattern('pattern_moved', FIXED_AT));
      const old = () => searchedBeforeStationsWereKept(kept());
      const knownAt =
        (station: StationId, progress: SearchProgress) =>
        (asked: StationId): SearchProgress =>
          asked.equals(station) ? progress : { state: 'gone' };
      const OLD_CONFIG = { agentFingerprint: 'config_old', config: null };
      const waiting: SearchProgress = {
        state: 'waiting',
        reason: 'Waiting for new tasks',
      };

      it.each([
        ['kept', kept],
        ['found at another of its stations', old],
      ])(
        'follows it at its own station, %s, and judges its change on the runs there',
        async (_how, pattern) => {
          const { service, saved, counted } = following({
            patterns: [pattern()],
            progress: knownAt(BUILD, merged(null, MERGED_AT)),
            now: MERGED_AT,
          });

          await service.searchSettled(WorkspaceId.of('ws_1'));

          const fixed = present(itemAt(saved, 0));

          expect(fixed.fixingSince).toEqual(MERGED_AT);
          expect(fixed.mainStation).toEqual(REVIEW);
          expect(fixed.keptSearchStation).toEqual(BUILD);

          const judged = following({
            patterns: [fixed],
            progress: knownAt(BUILD, merged(null, MERGED_AT)),
            now: new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS),
            runs: [100, 100],
          });

          await judged.service.processDue();

          expect(counted).toEqual([]);
          expect(judged.counted).toEqual([BUILD.value]);
        },
      );

      it('follows it again there when it looks again', async () => {
        const { service, saved } = following({
          patterns: [kept().searchEnded('No change was better', FIXED_AT)],
          progress: knownAt(BUILD, waiting),
        });

        await service.processDue();

        expect(itemAt(saved, 0)?.state).toBe('fixing');
      });

      it('stays back with the team when all that search has is a change that merged before the pattern left it', async () => {
        const left = kept().searchEnded('It is about another station', LATER);
        const { service, saved } = following({
          patterns: [left],
          progress: knownAt(BUILD, merged()),
          now: LATER,
        });

        await service.processDue();

        expect(saved).toEqual([]);
      });

      it.each([
        [
          'whose search has not ended',
          (pattern: Pattern) => pattern,
          {
            state: 'ended',
            reason: 'No change was better',
            waitsFor: 'team',
            comparedOn: null,
            handOver: null,
          },
          { state: 'searching' },
        ],
        [
          'whose search still goes on, before one whose change merged',
          (pattern: Pattern) => pattern,
          merged(),
          { state: 'searching' },
        ],
        [
          'whose change merged, before one whose search ended',
          (pattern: Pattern) => pattern,
          {
            state: 'ended',
            reason: 'No change was better',
            waitsFor: 'team',
            comparedOn: null,
            handOver: null,
          },
          merged(),
        ],
        [
          'whose search proposed the change that merged',
          (pattern: Pattern) =>
            searchedBeforeStationsWereKept(
              pattern.configChangeMerged({
                pullRequest: URL,
                files: null,
                mergedAt: MERGED_AT,
                basedOn: null,
                fingerprint: 'config_fix',
                takenAt: MERGED_AT,
              }),
            ),
          { state: 'waiting', reason: 'Waiting for new tasks' },
          merged(),
        ],
      ] as const)(
        'is found, when two stations know one, at the one %s',
        async (_which, made, atReview, atBuild) => {
          const { service, saved } = following({
            patterns: [made(old())],
            progress: (station) => (station.equals(BUILD) ? atBuild : atReview),
            now: MERGED_AT,
          });

          await service.searchSettled(WorkspaceId.of('ws_1'));

          expect(itemAt(saved, 0)?.keptSearchStation).toEqual(BUILD);
        },
      );

      it('waits with the verdict on its change while another search is asked for, also when that ask was cut off', async () => {
        const unappliedAt = new Date(MERGED_AT.getTime() + 4 * DAY_MS);
        const asked = kept()
          .configChangeMerged({
            pullRequest: URL,
            files: null,
            mergedAt: MERGED_AT,
            basedOn: null,
            fingerprint: 'config_fix',
            takenAt: MERGED_AT,
          })
          .stationConfigRead(
            {
              before: OLD_CONFIG,
              since: [{ ...OLD_CONFIG, beganAt: unappliedAt }],
            },
            unappliedAt,
          )
          .claimedForSearch(new Date(MERGED_AT.getTime() + 5 * DAY_MS));
        const { service, saved, counted } = following({
          patterns: [asked],
          progress: knownAt(BUILD, merged()),
          now: new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS),
          runs: [100, 100],
        });

        await service.processDue();

        expect(counted).toEqual([]);
        expect(saved).toEqual([]);
      });

      it('finds the station of its merged change again, once it is back with the team, after an ask that was cut off lost it', async () => {
        const unappliedAt = new Date(MERGED_AT.getTime() + 4 * DAY_MS);
        const lost = searchedBeforeStationsWereKept(
          kept()
            .configChangeMerged({
              pullRequest: URL,
              files: null,
              mergedAt: MERGED_AT,
              basedOn: null,
              fingerprint: 'config_fix',
              takenAt: MERGED_AT,
            })
            .stationConfigRead(
              {
                before: OLD_CONFIG,
                since: [{ ...OLD_CONFIG, beganAt: unappliedAt }],
              },
              unappliedAt,
            ),
        );
        const { service, counted } = following({
          patterns: [lost],
          progress: knownAt(BUILD, merged()),
          now: new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS),
          runs: [100, 100],
        });

        await service.processDue();

        expect(lost.state).toBe('surfaced');
        expect(counted).toEqual([BUILD.value]);
      });

      it('stays as it is when no station of the pattern knows it', async () => {
        const { service, saved } = following({
          patterns: [old()],
          progress: { state: 'gone' },
        });

        await service.searchSettled(WorkspaceId.of('ws_1'));

        expect(saved).toEqual([]);
      });

      it.each([
        [
          'asks the other stations for one that ended and said what it compared on',
          'tool-error',
          'fixing',
        ],
        [
          'does not for one whose end does not say, as the pattern may have left it',
          null,
          'surfaced',
        ],
      ] as const)('%s', async (_what, comparedOn, state) => {
        const before = old().searchEnded(
          'No change was better',
          FIXED_AT,
          'team',
          comparedOn,
        );
        const { service, saved } = following({
          patterns: [before],
          progress: knownAt(BUILD, waiting),
        });

        await service.processDue();

        expect((itemAt(saved, 0) ?? before).state).toBe(state);
      });
    });

    it('watches a pattern as fixing from the merge once its search’s config pull request merged, and checks the files the change made', async () => {
      const { service, saved } = following({
        patterns: [aSearchedPattern('pattern_merged', FIXED_AT)],
        progress: merged(),
        now: MERGED_AT,
      });

      await service.searchSettled(WorkspaceId.of('ws_1'));

      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        state: 'fixing',
        fixingSince: MERGED_AT,
        searchFix: { pullRequest: URL, mergedAt: MERGED_AT, verdict: null },
        configFix: { mergedAt: MERGED_AT, files: ['delivery.tf'] },
      });
    });

    it('records a canary’s verdict with its confidence before the pull request moves the pattern on', async () => {
      const passed = following({
        patterns: [aSearchedPattern('pattern_canary', FIXED_AT)],
        progress: {
          state: 'proposed',
          pullRequest: {
            state: 'open',
            url: null,
            canary: {
              pullRequest: URL,
              verdict: 'helped',
              confidence: 'high',
              at: MERGED_AT,
              from: 'canary',
            },
          },
        },
        now: MERGED_AT,
      });
      const failed = following({
        patterns: [aSearchedPattern('pattern_canary', FIXED_AT)],
        progress: {
          state: 'proposed',
          pullRequest: {
            state: 'closed',
            reason: 'The canary did worse than the live config.',
            canary: {
              pullRequest: URL,
              verdict: 'hurt',
              confidence: 'high',
              at: MERGED_AT,
              from: 'canary',
            },
          },
        },
        now: MERGED_AT,
      });

      await passed.service.searchSettled(WorkspaceId.of('ws_1'));
      await failed.service.searchSettled(WorkspaceId.of('ws_1'));

      expect(passed.saved[0]?.canaryVerdict).toEqual({
        pullRequest: URL,
        kind: 'helped',
        confidence: 'high',
        at: MERGED_AT,
        from: 'canary',
      });
      expect(failed.saved[0]).toMatchObject({
        state: 'surfaced',
        canaryVerdict: { kind: 'hurt', confidence: 'high' },
      });

      const unclear = following({
        patterns: [aSearchedPattern('pattern_canary', FIXED_AT)],
        progress: {
          state: 'proposed',
          pullRequest: {
            state: 'open',
            url: null,
            canary: {
              pullRequest: URL,
              verdict: 'inconclusive',
              confidence: 'medium',
              at: MERGED_AT,
              from: 'canary',
            },
          },
        },
        now: MERGED_AT,
      });

      await unclear.service.searchSettled(WorkspaceId.of('ws_1'));

      expect(firstOf(unclear.saved)?.canaryVerdict).toMatchObject({
        kind: 'inconclusive',
        confidence: 'medium',
      });
    });

    it('keeps a pattern fixing, saying why, while its search’s pick waits for the file in the repository, and drops the reason once the pull request opens (DOP-15)', async () => {
      const reason =
        'Spotlight keeps the pick and opens its config pull request once the station’s file lets it.';
      const since = new Date(FIXED_AT.getTime() + 60 * 1000);
      const blocked = following({
        patterns: [aSearchedPattern('pattern_blocked', FIXED_AT)],
        progress: {
          state: 'proposed',
          pullRequest: { state: 'blocked', reason, since },
        },
      });

      await blocked.service.searchSettled(WorkspaceId.of('ws_1'));

      const [kept] = blocked.saved;

      expect(kept).toMatchObject({
        state: 'fixing',
        fixingSince: null,
        searchEnd: null,
        searchBlock: { since, reason },
      });

      const opened = following({
        patterns: [kept],
        progress: {
          state: 'proposed',
          pullRequest: { state: 'open', url: null },
        },
      });

      await opened.service.searchSettled(WorkspaceId.of('ws_1'));

      expect(opened.saved[0]).toMatchObject({
        state: 'fixing',
        searchBlock: null,
      });

      const gaveUp = following({
        patterns: [kept],
        progress: {
          state: 'proposed',
          pullRequest: {
            state: 'closed',
            reason: 'Spotlight gave the pick up.',
          },
        },
      });

      await gaveUp.service.searchSettled(WorkspaceId.of('ws_1'));

      expect(gaveUp.saved[0]).toMatchObject({
        state: 'surfaced',
        searchEnd: { reason: 'Spotlight gave the pick up.' },
        searchBlock: null,
      });
    });

    it('sends a pattern back to the team, with the reason, once its search’s config pull request closed without a merge, and does not search again by itself', async () => {
      const reason =
        'A person closed the config pull request https://github.com/acme/config/pull/7 without merging it.';
      const { service, saved } = following({
        patterns: [aSearchedPattern('pattern_closed', FIXED_AT)],
        progress: {
          state: 'proposed',
          pullRequest: { state: 'closed', reason },
        },
      });

      await service.searchSettled(WorkspaceId.of('ws_1'));

      expect(saved[0]).toMatchObject({
        state: 'surfaced',
        searchEnd: { reason },
      });
      expect(saved[0]?.searchesAutomatically(LATER)).toBe(false);
    });

    it('takes a merged change that is undone as a reverted fix, also when the merge and the revert are heard together, or the pattern resolved', async () => {
      const revert = {
        by: PullRequestUrl.of('https://github.com/acme/config/pull/8'),
        reason: 'Builds broke',
      };
      const late = following({
        patterns: [aSearchedPattern('pattern_late', FIXED_AT)],
        progress: merged(revert),
      });

      await late.service.searchSettled(WorkspaceId.of('ws_1'));

      expect(late.saved[0]).toMatchObject({
        state: 'surfaced',
        fixRevert: { by: revert.by, reason: 'Builds broke', fix: URL },
        history: { merged: 0, closed: 1 },
      });

      const resolved = aSearchedPattern('pattern_resolved', FIXED_AT)
        .configChangeMerged({
          pullRequest: URL,
          files: null,
          mergedAt: FIXED_AT,
          basedOn: null,
          fingerprint: null,
          takenAt: null,
        })
        .stationConfigRead({ before: null, since: [] }, LATER)
        .quiet(LATER);
      const swept = following({
        patterns: [resolved],
        progress: merged({ by: null, reason: null }),
        now: new Date(LATER.getTime() + 60 * 60 * 1000),
      });

      expect(resolved.state).toBe('resolved');

      await swept.service.processDue();

      expect(swept.saved[0]).toMatchObject({
        state: 'surfaced',
        fixRevert: {
          by: null,
          reason:
            'An apply brought back the station config from before the change.',
          fix: URL,
        },
      });
    });

    it('records on its sweep a before/after verdict once four weeks passed since the merge, from the pattern’s corrections per run of its station', async () => {
      const fixing = aSearchedPattern(
        'pattern_judged',
        FIXED_AT,
      ).configChangeMerged({
        pullRequest: URL,
        files: null,
        mergedAt: MERGED_AT,
        basedOn: null,
        fingerprint: 'config_fix',
        takenAt: MERGED_AT,
      });
      const early = following({
        patterns: [fixing],
        progress: merged(),
        now: new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS - 1),
      });

      await early.service.processDue();

      expect(early.saved.filter((each) => each.searchFix?.verdict)).toEqual([]);

      const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
      const { service, saved, windows } = following({
        patterns: [fixing],
        progress: merged(),
        now: due,
        runs: [40, 40],
      });

      await service.processDue();

      expect(windows).toEqual([
        {
          from: new Date(MERGED_AT.getTime() - CHANGE_VERDICT_WINDOW_MS),
          to: MERGED_AT,
        },
        { from: MERGED_AT, to: due },
      ]);
      expect(saved[saved.length - 1]?.searchFix?.verdict).toMatchObject({
        kind: 'inconclusive',
        confidence: 'low',
        before: { count: 3, runs: 40 },
        after: { count: 0, runs: 40 },
        at: due,
      });
    });

    it('counts neither corrections nor runs from before the station took the change', async () => {
      const takenAt = new Date(MERGED_AT.getTime() + 3 * DAY_MS);
      const fixing = aSearchedPattern('pattern_late', FIXED_AT)
        .configChangeMerged({
          pullRequest: URL,
          files: null,
          mergedAt: MERGED_AT,
          basedOn: null,
          fingerprint: 'config_fix',
          takenAt: takenAt,
        })
        .joined(
          memberOf('between', 'task_9', new Date(takenAt.getTime() - DAY_MS)),
          true,
        );
      const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
      const { service, saved, windows } = following({
        patterns: [fixing],
        progress: merged(),
        now: due,
        runs: [40, 40],
      });

      await service.processDue();

      expect(windows[1]).toEqual({ from: takenAt, to: due });
      expect(saved[saved.length - 1]?.searchFix?.verdict).toMatchObject({
        before: { count: 3, runs: 40 },
        after: { count: 0, runs: 40 },
      });
    });

    it('gives no verdict on runs from before Spotlight saw the station take the change', async () => {
      const { service, saved, counted } = following({
        patterns: [
          aSearchedPattern('pattern_waiting', FIXED_AT).configChangeMerged({
            pullRequest: URL,
            files: null,
            mergedAt: MERGED_AT,
            basedOn: null,
            fingerprint: 'config_fix',
            takenAt: null,
          }),
        ],
        progress: merged(),
        now: new Date(MERGED_AT.getTime() + 10 * DAY_MS),
        runs: [3, 100, 125],
      });

      await service.processDue();

      expect(counted).toEqual([]);
      expect(saved.filter((each) => each.searchFix?.verdict)).toEqual([]);
    });

    it('sees the station take the change also once the pattern is back with the team, and judges it from then', async () => {
      const OLD_CONFIG = { agentFingerprint: 'config_old', config: null };
      const unappliedAt = new Date(MERGED_AT.getTime() + 4 * DAY_MS);
      const takenAt = new Date(MERGED_AT.getTime() + 6 * DAY_MS);
      const unapplied = aSearchedPattern('pattern_unapplied', FIXED_AT)
        .configChangeMerged({
          pullRequest: URL,
          files: null,
          mergedAt: MERGED_AT,
          basedOn: null,
          fingerprint: 'config_fix',
          takenAt: null,
        })
        .stationConfigRead(
          {
            before: OLD_CONFIG,
            since: [{ ...OLD_CONFIG, beganAt: unappliedAt }],
          },
          unappliedAt,
        );
      const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
      const { service, saved, windows } = following({
        patterns: [unapplied],
        progress: merged(null, takenAt),
        now: due,
        runs: [40, 40],
      });

      await service.processDue();

      expect(unapplied.state).toBe('surfaced');
      expect(itemAt(windows, 1)).toEqual({ from: takenAt, to: due });
      expect(itemAt(saved, 0)?.searchFix).toMatchObject({
        takenAt,
        verdict: { kind: 'inconclusive', after: { count: 0, runs: 40 } },
      });
    });

    describe('a change Spotlight has not seen the station take 28 days after the merge', () => {
      const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
      const untaken = (fingerprint: string | null = 'config_fix') =>
        aSearchedPattern('pattern_untaken', FIXED_AT)
          .configChangeMerged({
            pullRequest: URL,
            files: null,
            mergedAt: MERGED_AT,
            basedOn: null,
            fingerprint,
            takenAt: null,
          })
          .stationConfigRead({ before: null, since: [] }, MERGED_AT)
          .joined(
            memberOf(
              'since_the_merge',
              'task_9',
              new Date(MERGED_AT.getTime() + DAY_MS),
            ),
            true,
          );
      const swept = async (input: {
        pattern: Pattern;
        runs: readonly number[];
        now?: Date;
        takenAt?: Date;
      }) => {
        input.pattern.pullEvents();

        const run = following({
          patterns: [input.pattern],
          progress: merged(null, input.takenAt ?? null),
          now: input.now ?? due,
          runs: input.runs,
        });

        await run.service.processDue();

        const last = itemAt(run.saved, run.saved.length - 1) ?? input.pattern;

        return {
          ...run,
          last,
          events: last.pullEvents().map((each) => each.kind),
        };
      };

      it('goes back to the team with that, not as opened again, when the station ran since the merge', async () => {
        const { last, windows, events } = await swept({
          pattern: untaken(),
          runs: [12],
        });
        const reason =
          'Not exercised: Spotlight had not seen the station take the change 28 days after it merged, so it could not tell whether it helped.';

        expect(windows).toEqual([{ from: MERGED_AT, to: due }]);
        expect(last).toMatchObject({
          state: 'surfaced',
          searchFix: { verdict: { kind: 'not-exercised', take: 'not-seen' } },
          searchEnd: { at: due, reason, waitsFor: 'apply' },
        });
        expect(events).toContain('pattern.surfaced');
        expect(events).not.toContain('pattern.reopened');
        expect(events).not.toContain('pattern.change-worse');
        expect(last.searchesAutomatically(LATER)).toBe(false);
        expect(last.searchesAutomatically(LATER, true)).toBe(false);
      });

      it('stays fixing while the station ran nothing, and goes back once it runs without the change', async () => {
        const quiet = await swept({ pattern: untaken(), runs: [0] });

        expect(quiet.last).toMatchObject({
          state: 'fixing',
          searchFix: { verdict: { take: 'not-seen' } },
        });

        const later = new Date(due.getTime() + 40 * DAY_MS);
        const ran = await swept({
          pattern: quiet.last,
          runs: [1],
          now: later,
        });

        expect(ran.last).toMatchObject({
          state: 'surfaced',
          searchEnd: { at: later, waitsFor: 'apply' },
        });
        expect(ran.saved).toHaveLength(1);
      });

      it('is not saved again by a sweep that finds nothing new', async () => {
        const quiet = await swept({ pattern: untaken(), runs: [0] });
        const again = await swept({ pattern: quiet.last, runs: [0] });

        expect(again.saved).toEqual([]);
      });

      it('no longer asks to apply the change once Spotlight sees the station take it after all', async () => {
        const left = await swept({ pattern: untaken(), runs: [12] });
        const takenAt = new Date(due.getTime() + DAY_MS);
        const taken = await swept({
          pattern: left.last,
          runs: [12],
          now: new Date(takenAt.getTime() + 1),
          takenAt,
        });

        expect(taken.last).toMatchObject({
          state: 'surfaced',
          searchFix: { takenAt },
          searchEnd: { at: due, waitsFor: 'applied' },
        });
      });

      it('says that a person reverted the change, and not to apply it, once they did', async () => {
        const left = await swept({ pattern: untaken(), runs: [12] });
        const by = PullRequestUrl.of('https://github.com/acme/config/pull/8');
        const run = following({
          patterns: [left.last],
          progress: merged({ by, reason: 'Not needed' }),
          now: new Date(due.getTime() + DAY_MS),
        });

        await run.service.processDue();

        expect(itemAt(run.saved, run.saved.length - 1)).toMatchObject({
          state: 'surfaced',
          searchEnd: null,
          searchFix: null,
          fixRevert: { by, reason: 'Not needed', fix: URL },
        });
      });

      it('records a take seen later without judging it, and counts quiet days and corrections from it', async () => {
        const { last } = await swept({ pattern: untaken(), runs: [0] });
        const takenAt = new Date(due.getTime() + DAY_MS);
        const taken = await swept({
          pattern: last,
          runs: [5],
          now: new Date(takenAt.getTime() + DAY_MS),
          takenAt,
        });

        expect(taken.last).toMatchObject({
          state: 'fixing',
          searchFix: { takenAt, verdict: { take: 'not-seen' } },
        });

        const quietAt = new Date(takenAt.getTime() + RESOLVED_AFTER_MS);

        expect(taken.last.quiet(new Date(quietAt.getTime() - 1)).state).toBe(
          'fixing',
        );
        expect(taken.last.quiet(quietAt).state).toBe('resolved');
        expect(
          taken.last.joined(
            memberOf(
              'since_the_take',
              'task_9',
              new Date(takenAt.getTime() + 1),
            ),
            true,
          ).state,
        ).toBe('surfaced');
      });

      it('is the same when the station took it only after the 28 days', async () => {
        const { last } = await swept({
          pattern: untaken(),
          runs: [5],
          now: new Date(due.getTime() + 2 * DAY_MS),
          takenAt: new Date(due.getTime() + DAY_MS),
        });

        expect(last).toMatchObject({
          state: 'fixing',
          searchFix: { verdict: { kind: 'not-exercised', take: 'not-seen' } },
        });
      });

      it('says only that it cannot tell for a change whose config it did not keep, however its runs went', async () => {
        const early = await swept({
          pattern: untaken(null),
          runs: [3, 100, 125],
          now: new Date(due.getTime() - 1),
        });

        expect(early.saved).toEqual([]);

        const { last, counted } = await swept({
          pattern: untaken(null),
          runs: [3, 100],
        });

        expect(counted).toEqual([]);
        expect(last.searchFix?.verdict).toMatchObject({
          kind: 'unmeasured',
          take: 'not-known',
        });
      });
    });

    describe('while the window runs (DOP-23)', () => {
      const NOW = new Date(MERGED_AT.getTime() + 10 * DAY_MS);
      const fixing = () =>
        aSearchedPattern('pattern_early', FIXED_AT).configChangeMerged({
          pullRequest: URL,
          files: null,
          mergedAt: MERGED_AT,
          basedOn: null,
          fingerprint: 'config_fix',
          takenAt: MERGED_AT,
        });

      it('judges a decisive drop on the hourly sweep, on runs old enough to have been corrected', async () => {
        const { service, saved, windows } = following({
          patterns: [fixing()],
          progress: merged(),
          now: NOW,
          runs: [3, 100, 125],
        });

        await service.processDue();

        expect(windows).toEqual([
          {
            from: new Date(MERGED_AT.getTime() - CHANGE_VERDICT_WINDOW_MS),
            to: MERGED_AT,
          },
          {
            from: MERGED_AT,
            to: new Date(NOW.getTime() - CORRECTION_LAG_MS),
          },
          {
            from: new Date(MERGED_AT.getTime() - CORRECTION_LAG_MS),
            to: NOW,
          },
        ]);
        expect(saved[saved.length - 1]?.searchFix?.verdict).toEqual({
          kind: 'helped',
          confidence: 'medium',
          before: { count: 3, runs: 3 },
          after: { count: 0, runs: 100 },
          pValue: null,
          at: NOW,
          afterDays: 10,
        });
      });

      it('waits while the runs after cannot yet tell a drop from noise', async () => {
        const { service, saved } = following({
          patterns: [fixing()],
          progress: merged(),
          now: NOW,
          runs: [100, 20, 40],
        });

        await service.processDue();

        expect(saved.filter((each) => each.searchFix?.verdict)).toEqual([]);
      });

      it('suggests a revert as soon as the pattern clearly comes back more often per run', async () => {
        let back = fixing();

        for (let each = 0; each < 30; each += 1) {
          back = back.joined(
            memberOf(
              `pattern_early_after_${each}`,
              'task_9',
              new Date(MERGED_AT.getTime() + (each + 1) * 60 * 60 * 1000),
            ),
            true,
          );
        }
        back.pullEvents();

        const { service, saved } = following({
          patterns: [back],
          progress: merged(),
          now: NOW,
          runs: [100, 30, 40],
        });

        await service.processDue();

        const judged = itemAt(saved, saved.length - 1);

        expect(judged?.searchFix?.verdict).toMatchObject({
          kind: 'worse',
          before: { count: 3, runs: 100 },
          after: { count: 30, runs: 40 },
          afterDays: 10,
        });
        expect(judged?.pullEvents()).toContainEqual(
          expect.objectContaining({
            kind: 'pattern.change-worse',
            before: '3 in 100 runs',
            after: '30 in 40 runs',
            afterDays: 10,
          }),
        );
      });

      describe('a usage pattern, on the per-run signal a replay gate scores (DOP-25)', () => {
        const MISSING =
          '<tool_use_error>Unknown skill: api-contract-check</tool_use_error>';
        const searchedUsage = (
          error: string | null = MISSING,
          takenAt: Date = MERGED_AT,
        ) =>
          Pattern.ofFinding({
            id: PatternId.of('pattern_usage'),
            workspaceId: WorkspaceId.of('ws_1'),
            teamId: TeamId.of('team_1'),
            lineId: LineId.of('line_1'),
            finding: UsageFinding.of({
              detector: 'failing-tool-call',
              stationId: StationId.of('station_build'),
              subject: JSON.stringify(['Skill', null, error]),
              summary: 'Implementation runs fail Skill on 16 tasks',
              proposal: 'Fix what makes Skill fail in the runs',
              measure: {
                value: 16,
                threshold: 3,
                unit: 'tasks',
                currency: null,
              },
              runs: 16,
              tasks: 16,
              from: new Date(FIXED_AT.getTime() - DAY_MS),
              to: FIXED_AT,
              agentFingerprint: null,
              facts: [],
              examples: [],
              namedTasks: [],
            }),
            now: FIXED_AT,
            surfaces: true,
          })
            .filed({ kind: 'search' }, FIXED_AT)
            .configChangeMerged({
              pullRequest: URL,
              files: null,
              mergedAt: MERGED_AT,
              basedOn: null,
              fingerprint: 'config_fix',
              takenAt: takenAt,
            });
        const before = {
          from: new Date(MERGED_AT.getTime() - CHANGE_VERDICT_WINDOW_MS),
          to: MERGED_AT,
        };

        it('judges a decisive drop early, with no correction lag to wait for', async () => {
          const { service, saved, windows } = following({
            patterns: [searchedUsage()],
            progress: merged(),
            now: NOW,
            recurrences: [
              { count: 16, runs: 16 },
              { count: 0, runs: 20 },
            ],
          });

          await service.processDue();

          expect(windows).toEqual([before, { from: MERGED_AT, to: NOW }]);
          expect(saved[saved.length - 1]?.searchFix?.verdict).toEqual({
            kind: 'helped',
            confidence: 'medium',
            before: { count: 16, runs: 16 },
            after: { count: 0, runs: 20 },
            pValue: null,
            at: NOW,
            afterDays: 10,
          });
        });

        it.each([
          ['early', NOW],
          [
            'at the window end',
            new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS),
          ],
        ] as const)(
          'reads the runs after only from when the station took the change, %s',
          async (_when, now) => {
            const takenAt = new Date(MERGED_AT.getTime() + 3 * DAY_MS);
            const { service, saved, windows } = following({
              patterns: [searchedUsage(MISSING, takenAt)],
              progress: merged(),
              now,
              recurrences: [
                { count: 16, runs: 16 },
                { count: 0, runs: 20 },
              ],
            });

            await service.processDue();

            expect(windows).toEqual([before, { from: takenAt, to: now }]);
            expect(
              itemAt(saved, saved.length - 1)?.searchFix?.verdict,
            ).toMatchObject({ kind: 'helped', after: { count: 0, runs: 20 } });
          },
        );

        it('waits on too few runs since the merge', async () => {
          const { service, saved } = following({
            patterns: [searchedUsage()],
            progress: merged(),
            now: NOW,
            recurrences: [
              { count: 16, runs: 16 },
              { count: 0, runs: 3 },
            ],
          });

          await service.processDue();

          expect(saved.filter((each) => each.searchFix?.verdict)).toEqual([]);
        });

        it('suggests a revert early when the runs show it clearly more often', async () => {
          const { service, saved } = following({
            patterns: [searchedUsage()],
            progress: merged(),
            now: NOW,
            recurrences: [
              { count: 2, runs: 300 },
              { count: 30, runs: 40 },
            ],
          });

          await service.processDue();

          expect(itemAt(saved, saved.length - 1)?.pullEvents()).toContainEqual(
            expect.objectContaining({
              kind: 'pattern.change-worse',
              before: '2 in 300 runs',
              after: '30 in 40 runs',
              afterDays: 10,
            }),
          );
        });

        it('decides at the window end on the whole window after', async () => {
          const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
          const { service, saved, windows } = following({
            patterns: [searchedUsage()],
            progress: merged(),
            now: due,
            recurrences: [
              { count: 5, runs: 100 },
              { count: 5, runs: 100 },
            ],
          });

          await service.processDue();

          expect(windows).toEqual([before, { from: MERGED_AT, to: due }]);
          expect(saved[saved.length - 1]?.searchFix?.verdict).toMatchObject({
            kind: 'no-effect',
            before: { count: 5, runs: 100 },
            after: { count: 5, runs: 100 },
          });
        });

        it('reopens it and suggests a revert at the window end when its share of runs rose to every run (R11-P3-35)', async () => {
          const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
          const { service, saved } = following({
            patterns: [searchedUsage()],
            progress: merged(),
            now: due,
            recurrences: [
              { count: 13, runs: 28 },
              { count: 18, runs: 18 },
            ],
          });

          await service.processDue();

          const judged = itemAt(saved, saved.length - 1);

          expect(judged?.searchFix?.verdict?.kind).toBe('worse');
          expect(judged?.state).toBe('surfaced');
          expect(judged?.pullEvents()).toContainEqual(
            expect.objectContaining({
              kind: 'pattern.change-worse',
              before: '13 in 28 runs',
              after: '18 in 18 runs',
            }),
          );
        });

        it('keeps the window before as read on the most runs, as run digests are purged after 30 days', async () => {
          const read = following({
            patterns: [searchedUsage()],
            progress: merged(),
            now: new Date(MERGED_AT.getTime() + DAY_MS),
            recurrences: [
              { count: 16, runs: 16 },
              { count: 0, runs: 3 },
            ],
          });

          await read.service.processDue();

          const kept = itemAt(read.saved, read.saved.length - 1);

          expect(kept?.searchFix).toMatchObject({
            before: { count: 16, runs: 16 },
            verdict: null,
          });

          const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
          const purged = following({
            patterns: kept ? [kept] : [],
            progress: merged(),
            now: due,
            recurrences: [
              { count: 0, runs: 0 },
              { count: 0, runs: 30 },
            ],
          });

          await purged.service.processDue();

          expect(purged.windows).toEqual([{ from: MERGED_AT, to: due }]);
          expect(
            purged.saved[purged.saved.length - 1]?.searchFix,
          ).toMatchObject({
            before: { count: 16, runs: 16 },
            verdict: {
              kind: 'helped',
              before: { count: 16, runs: 16 },
              after: { count: 0, runs: 30 },
            },
          });
        });

        it('takes no early look on a cut read of the runs since the merge, as its sample would slide', async () => {
          const { service, saved } = following({
            patterns: [searchedUsage()],
            progress: merged(),
            now: NOW,
            recurrences: [
              { count: 16, runs: 16 },
              { count: 0, runs: 2_000, cut: true },
            ],
          });

          await service.processDue();

          expect(saved.filter((each) => each.searchFix?.verdict)).toEqual([]);
        });

        it('stays unmeasured when no run before the merge could tell', async () => {
          const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
          const { service, saved } = following({
            patterns: [searchedUsage()],
            progress: merged(),
            now: due,
            recurrences: [
              { count: 0, runs: 0 },
              { count: 0, runs: 30 },
            ],
          });

          await service.processDue();

          expect(saved[saved.length - 1]?.searchFix).toMatchObject({
            verdict: { kind: 'unmeasured' },
          });
          expect(saved[saved.length - 1]?.searchFix?.before).toBeUndefined();
        });

        it('reads Insights’ outcome of the change instead when its signal cannot be read on a run (DOP-44, R11-P3-35)', async () => {
          const { service, saved, windows } = following({
            patterns: [searchedUsage(null)],
            progress: merged(),
            now: NOW,
            outcome: {
              kind: 'measured',
              measures: [
                {
                  measure: 'follow-ups-per-run',
                  worse: false,
                  runsBefore: 30,
                  runsAfter: 10,
                },
                {
                  measure: 'sent-back-or-held-rate',
                  worse: false,
                  runsBefore: 30,
                  runsAfter: 10,
                },
              ],
            },
          });

          await service.processDue();

          expect(windows).toEqual([]);
          expect(saved[saved.length - 1]?.searchFix?.verdict).toMatchObject({
            kind: 'inconclusive',
            before: null,
            after: null,
            counts: 'station-outcome',
            measured: { worseOn: [], runsBefore: 30, runsAfter: 10 },
          });
        });
      });

      describe('a change whose pattern Spotlight cannot count per run, as a removed skill (DOP-44)', () => {
        const unused = (takenAt: Date | null = MERGED_AT) =>
          Pattern.ofFinding({
            id: PatternId.of('pattern_unused_skill'),
            workspaceId: WorkspaceId.of('ws_1'),
            teamId: TeamId.of('team_1'),
            lineId: LineId.of('line_1'),
            finding: UsageFinding.of({
              detector: 'unused-skill',
              stationId: StationId.of('station_build'),
              subject: 'deploy-runbook',
              summary: 'Spec runs never load the deploy-runbook skill',
              proposal: 'Remove the deploy-runbook skill',
              measure: {
                value: 40,
                threshold: 20,
                unit: 'runs',
                currency: null,
              },
              runs: 40,
              tasks: 30,
              from: new Date(FIXED_AT.getTime() - DAY_MS),
              to: FIXED_AT,
              agentFingerprint: null,
              facts: [],
              examples: [],
              namedTasks: [],
            }),
            now: FIXED_AT,
            surfaces: true,
          })
            .filed({ kind: 'search' }, FIXED_AT)
            .configChangeMerged({
              pullRequest: URL,
              files: null,
              mergedAt: MERGED_AT,
              basedOn: null,
              fingerprint: 'config_fix',
              takenAt: takenAt,
            });

        it('suggests a revert once Insights measured the station worse, though a person merged it, and judges no harm of its own (R11-P3-35)', async () => {
          const pattern = unused();

          expect(pattern.watchesStationHarm).toBe(true);
          expect(pattern.canaryVerdict).toBeNull();

          const { service, saved, windows, asked } = following({
            patterns: [pattern],
            progress: merged(),
            now: NOW,
            outcome: {
              kind: 'measured',
              measures: [
                {
                  measure: 'follow-ups-per-run',
                  worse: false,
                  runsBefore: 30,
                  runsAfter: 10,
                },
                {
                  measure: 'sent-back-or-held-rate',
                  worse: true,
                  runsBefore: 30,
                  runsAfter: 10,
                },
              ],
            },
          });

          await service.processDue();

          expect(asked).toEqual([
            {
              workspaceId: WorkspaceId.of('ws_1'),
              stationId: StationId.of('station_build'),
              pullRequest: URL,
            },
          ]);
          expect(windows).toEqual([]);

          const judged = itemAt(saved, saved.length - 1);

          expect(judged?.searchFix?.verdict).toMatchObject({
            kind: 'worse',
            before: null,
            after: null,
            counts: 'station-outcome',
            measured: {
              worseOn: ['sent-back-or-held-rate'],
              runsBefore: 30,
              runsAfter: 10,
            },
          });
          expect(judged?.pullEvents()).toContainEqual(
            expect.objectContaining({
              kind: 'pattern.change-worse',
              pullRequest: URL,
              counts: 'station-outcome',
              before: '30 runs',
              after: '10 runs, worse on sent-back-or-held-rate',
            }),
          );
        });

        it('says nothing while Insights still measures the change', async () => {
          const { service, saved } = following({
            patterns: [unused()],
            progress: merged(),
            now: NOW,
            outcome: { kind: 'measuring' },
          });

          await service.processDue();

          expect(saved.filter((each) => each.searchFix?.verdict)).toEqual([]);
        });

        it('finds no harm, and suggests no revert, once Insights measured the station no worse', async () => {
          const { service, saved } = following({
            patterns: [unused()],
            progress: merged(),
            now: NOW,
            outcome: {
              kind: 'measured',
              measures: [
                {
                  measure: 'follow-ups-per-run',
                  worse: false,
                  runsBefore: 30,
                  runsAfter: 10,
                },
                {
                  measure: 'sent-back-or-held-rate',
                  worse: false,
                  runsBefore: 30,
                  runsAfter: 10,
                },
              ],
            },
          });

          await service.processDue();

          const judged = itemAt(saved, saved.length - 1);

          expect(judged?.searchFix?.verdict).toMatchObject({
            kind: 'inconclusive',
            counts: 'station-outcome',
          });
          expect(judged?.state).toBe('fixing');
          expect(judged?.pullEvents()).not.toContainEqual(
            expect.objectContaining({ kind: 'pattern.change-worse' }),
          );
        });

        it('is inconclusive when Insights ended its outcome without a comparison', async () => {
          const { service, saved } = following({
            patterns: [unused()],
            progress: merged(),
            now: NOW,
            outcome: { kind: 'uncompared' },
          });

          await service.processDue();

          expect(
            itemAt(saved, saved.length - 1)?.searchFix?.verdict,
          ).toMatchObject({ kind: 'inconclusive', counts: 'station-outcome' });
        });

        it.each([
          [[40], 'inconclusive'],
          [[0], 'not-exercised'],
        ] as const)(
          'ends the watch without Insights’ outcome by whether any run took the change (runs %j: %s)',
          async (runs, kind) => {
            const due = new Date(
              MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS,
            );
            const { service, saved, windows } = following({
              patterns: [unused()],
              progress: merged(),
              now: due,
              runs,
              outcome: { kind: 'unseen' },
            });

            await service.processDue();

            expect(windows).toEqual([{ from: MERGED_AT, to: due }]);
            expect(
              itemAt(saved, saved.length - 1)?.searchFix?.verdict,
            ).toMatchObject({ kind, counts: 'station-outcome' });
          },
        );

        it('checks nothing when Spotlight never saw the station take the change, and leaves it to the team once the station ran', async () => {
          const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
          const { service, saved } = following({
            patterns: [
              unused(null).stationConfigRead(
                { before: null, since: [] },
                MERGED_AT,
              ),
            ],
            progress: merged(),
            now: due,
            runs: [12],
            outcome: { kind: 'unseen' },
          });

          await service.processDue();

          expect(itemAt(saved, saved.length - 1)).toMatchObject({
            state: 'surfaced',
            searchFix: {
              verdict: {
                kind: 'not-exercised',
                counts: 'station-outcome',
                take: 'not-seen',
              },
            },
            searchEnd: {
              reason:
                'Not exercised: Spotlight had not seen the station take the change 28 days after it merged, so the harm watch checked nothing.',
              waitsFor: 'apply',
            },
          });
        });

        it('is inconclusive, and has seen the take, when Insights still collects runs on the change at the end', async () => {
          const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
          const { service, saved } = following({
            patterns: [
              unused(null).stationConfigRead(
                { before: null, since: [] },
                MERGED_AT,
              ),
            ],
            progress: merged(),
            now: due,
            runs: [12],
            outcome: { kind: 'measuring' },
          });

          await service.processDue();

          const judged = itemAt(saved, saved.length - 1);

          expect(judged).toMatchObject({
            state: 'fixing',
            awaitsTake: false,
            searchFix: {
              takenAt: due,
              verdict: { kind: 'inconclusive', counts: 'station-outcome' },
            },
          });
          expect(judged?.searchFix?.verdict?.take).toBeUndefined();
        });

        it('takes Insights’ outcome as seeing the take, since it measures only runs on the change', async () => {
          const { service, saved } = following({
            patterns: [unused(null)],
            progress: merged(),
            now: NOW,
            outcome: {
              kind: 'measured',
              measures: [
                {
                  measure: 'follow-ups-per-run',
                  worse: true,
                  runsBefore: 30,
                  runsAfter: 10,
                },
              ],
            },
          });

          await service.processDue();

          expect(itemAt(saved, saved.length - 1)).toMatchObject({
            awaitsTake: false,
            searchFix: { takenAt: NOW, verdict: { kind: 'worse' } },
          });
        });

        it('says no run tried the change when none came after the station took it', async () => {
          const takenAt = new Date(MERGED_AT.getTime() + 3 * DAY_MS);
          const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
          const { service, saved, windows } = following({
            patterns: [unused(takenAt)],
            progress: merged(),
            now: due,
            runs: [0],
            outcome: { kind: 'unseen' },
          });

          await service.processDue();

          expect(windows).toEqual([{ from: takenAt, to: due }]);
          expect(
            itemAt(saved, saved.length - 1)?.searchFix?.verdict,
          ).toMatchObject({ kind: 'not-exercised', counts: 'station-outcome' });
        });
      });
    });

    it('judges an unused skill’s removal merged without a canary on Insights’ outcome, and suggests a revert when it measured the station worse (DOP-16, R11-P3-35)', async () => {
      const vouched = aSearchedPattern('pattern_unused', FIXED_AT)
        .canaryConcluded({
          pullRequest: URL,
          verdict: 'helped',
          confidence: 'medium',
          at: MERGED_AT,
          from: 'unused-removal',
        })
        .configChangeMerged({
          pullRequest: URL,
          files: null,
          mergedAt: MERGED_AT,
          basedOn: null,
          fingerprint: 'config_fix',
          takenAt: MERGED_AT,
        });
      const due = new Date(MERGED_AT.getTime() + CHANGE_VERDICT_WINDOW_MS);
      const { service, saved } = following({
        patterns: [vouched],
        progress: merged(),
        now: due,
        outcome: {
          kind: 'measured',
          measures: [
            {
              measure: 'follow-ups-per-run',
              worse: true,
              runsBefore: 30,
              runsAfter: 10,
            },
            {
              measure: 'sent-back-or-held-rate',
              worse: false,
              runsBefore: 30,
              runsAfter: 10,
            },
          ],
        },
      });

      await service.processDue();

      const judged = itemAt(saved, saved.length - 1);

      expect(judged?.searchFix?.verdict).toMatchObject({
        kind: 'worse',
        counts: 'station-outcome',
      });
      expect(judged?.pullEvents()).toContainEqual(
        expect.objectContaining({
          kind: 'pattern.change-worse',
          counts: 'station-outcome',
        }),
      );
    });
  });
});

describe('following one task filed for linked patterns (R7-7)', () => {
  it('moves each pattern filed to the task on when its fix merges, each by its own rule', async () => {
    const taskId = TaskId.of('fix_lint');
    const tasks = ['task_a', 'task_b', 'task_c'];
    const lead = aToolCallPattern({
      id: 'pattern_failing',
      detector: 'failing-tool-call',
      command: 'bash',
      tasks,
      at: FIXED_AT,
    }).filed({ kind: 'task', taskId }, FIXED_AT);
    const follower = aToolCallPattern({
      id: 'pattern_loop',
      detector: 'retry-loop',
      command: 'bash',
      tasks,
      at: FIXED_AT,
    })
      .linkedTo(lead, 'Same failing command, bash, on the same tasks', FIXED_AT)
      .filed({ kind: 'task', taskId }, FIXED_AT);
    const saved: Pattern[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixedIn: async () => lead,
        revertedIn: async () => [],
        cameBackAfter: async () => [],
        allClosedIn: async () => [],
        lock: async () => {},
        allFixedIn: async () => [lead, follower],
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({ decided: async () => {} }),
      partial<WorkPort>({
        taskWithPullRequest: async () => taskId,
        task: async () => null,
      }),
      partial<RoutesPort>({}),
      partial<StationConfigChecks>({ configFilesOf: async () => [] }),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => FIXED_AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    await following.closed({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: 'https://github.com/acme/api/pull/170',
      merged: true,
      closedAt: null,
      recordedAt: FIXED_AT,
    });

    expect(
      saved.map((each) => [
        each.id.value,
        each.state,
        each.evidence.source === 'usage'
          ? each.evidence.settling?.waitingFor
          : null,
      ]),
    ).toEqual([
      ['pattern_failing', 'fixing', 'window-end'],
      ['pattern_loop', 'fixing', 'window-end'],
    ]);
  });
});

describe('following one station search asked for linked patterns (R9)', () => {
  const tasks = ['task_a', 'task_b', 'task_c'];
  const ENDED = 'The search found no candidate better than the live config.';
  const MERGED = new Date(FIXED_AT.getTime() + 60 * 60 * 1000);
  const linkedSearch = () => {
    const lead = aToolCallPattern({
      id: 'pattern_loop',
      detector: 'retry-loop',
      command: 'bash',
      tasks,
      at: FIXED_AT,
      promptAsks: 'Run the docs lint again until it passes.',
    })
      .claimedForSearch(FIXED_AT)
      .filedToSearch(FIXED_AT, FIXED_AT);
    const follower = aToolCallPattern({
      id: 'pattern_failing',
      detector: 'failing-tool-call',
      command: 'bash',
      tasks,
      at: FIXED_AT,
    })
      .linkedTo(lead, 'Same failing command, bash, on the same tasks', FIXED_AT)
      .searchJoined(lead, FIXED_AT);

    return [lead, follower];
  };

  const following = (
    patterns: readonly Pattern[],
    progress: SearchProgress,
    now = FIXED_AT,
  ) => {
    const saved: Pattern[] = [];
    const asked: string[] = [];
    const steps: string[] = [];
    const service = new FollowThrough(
      partial<PatternRepository>({
        followingSearches: async () => [...patterns],
        lock: async (ids) => {
          steps.push(`locks ${ids.map((each) => each.value).join(', ')}`);
        },
        save: async (pattern) => {
          steps.push(`saves ${pattern.id.value}`);
          saved.push(pattern);
        },
      }),
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        // Only the lead asked: the search knows no ask of the follower.
        progress: async (ask) => {
          asked.push(ask.patternId.value);
          return ask.patternId.value === 'pattern_loop'
            ? progress
            : { state: 'gone' };
        },
      }),
      partial<StationConfigChecks>({ filesOfChange: async () => null }),
      NO_LINES,
      partial<PatternFiling>({}),
      partial<RunCountsPort>({}),
      outcomesFake,
      partial<PatternSignals>({}),
      { now: () => now, sleep: async () => {} },
      { inTransaction: (work) => work() },
      quietLogger,
      entriesApart(() => new Date()).apart,
      partial<PullRequestMergesPort>({ mergedAt: async () => new Map() }),
    );

    return { service, saved, asked, steps };
  };

  it('settles the pattern that asked for the search before the one that went to it, whatever the order read', async () => {
    const { service, steps } = following([...linkedSearch()].reverse(), {
      state: 'ended',
      reason: ENDED,
      waitsFor: 'team',
      comparedOn: null,
      handOver: null,
    });

    await service.searchSettled(WorkspaceId.of('ws_1'));

    // Locked together before the first is saved, so that no sorting of the line waits for one while it holds the other.
    expect(steps).toEqual([
      'locks pattern_loop, pattern_failing',
      'saves pattern_loop',
      'saves pattern_failing',
    ]);
  });

  it('sends every pattern of the link back to the team, with why, when the search ends', async () => {
    const { service, saved, asked } = following(linkedSearch(), {
      state: 'ended',
      reason: ENDED,
      waitsFor: 'team',
      comparedOn: null,
      handOver: null,
    });

    await service.searchSettled(WorkspaceId.of('ws_1'));

    expect(asked).toEqual(['pattern_loop', 'pattern_loop']);
    expect(
      saved.map((each) => [each.id.value, each.state, each.searchEnd?.reason]),
    ).toEqual([
      ['pattern_loop', 'surfaced', ENDED],
      ['pattern_failing', 'surfaced', ENDED],
    ]);
    expect(saved.flatMap((each) => each.pullEvents())).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'pattern.search-ended',
          patternId: PatternId.of('pattern_failing'),
        }),
      ]),
    );
  });

  it('watches every pattern of the link from the merge when the search’s config pull request merges, each by its own rule', async () => {
    const { service, saved } = following(
      linkedSearch(),
      {
        state: 'proposed',
        pullRequest: {
          state: 'merged',
          url: PullRequestUrl.of('https://github.com/acme/config/pull/7'),
          repository: 'acme/config',
          path: 'teams/core/lab.tf',
          mergedAt: MERGED,
          basedOn: null,
          fingerprint: null,
          appliedAt: null,
          revert: null,
        },
      },
      MERGED,
    );

    await service.searchSettled(WorkspaceId.of('ws_1'));

    expect(
      saved.map((each) => [
        each.id.value,
        each.state,
        each.fixingSince?.toISOString(),
        each.searchFix?.pullRequest.value,
      ]),
    ).toEqual([
      [
        'pattern_loop',
        'fixing',
        MERGED.toISOString(),
        'https://github.com/acme/config/pull/7',
      ],
      [
        'pattern_failing',
        'fixing',
        MERGED.toISOString(),
        'https://github.com/acme/config/pull/7',
      ],
    ]);
  });
});
