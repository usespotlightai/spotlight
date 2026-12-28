import {
  type CheckedConfigFix,
  type PatternConfigFix,
  Pattern,
  type PatternStage,
  WITHDRAWN_UNSEEN_MS,
  DISMISSED_FOR_MS,
  type PatternMember,
  READY_WITHIN_MS,
  RESOLVED_AFTER_MS,
  SEARCH_CLAIM_MS,
  SEARCH_RESTARTED_AFTER_MS,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import {
  CHANGE_VERDICT_WINDOW_MS,
  untakenVerdictOf,
} from '@maintenance/domain/services/config-change-verdict';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  type FindingProse,
  text,
  value,
} from '@maintenance/domain/value-objects/finding-prose';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternRoute } from '@maintenance/domain/value-objects/pattern-route';
import {
  UsageFinding,
  type UsageFindingParts,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, expectTypeOf, it } from 'vitest';

const NOW = new Date('2026-11-20T10:00:00.000Z');

const DAY_MS = 24 * 60 * 60 * 1000;

const at = (days: number) => new Date(NOW.getTime() + days * DAY_MS);

let corrections = 0;

const member = (task: string, when = NOW): PatternMember => {
  corrections += 1;
  return {
    correctionId: CorrectionId.of(`corr_${corrections}`),
    taskId: TaskId.of(task),
    stationId: StationId.of('station_build'),
    at: when,
    by: 'person' as const,
    revert: false,
  };
};

const started = (
  first = member('task_1'),
  surfaces = true,
  type: 'codebase' | 'station' = 'codebase',
) =>
  Pattern.ofCorrection({
    id: PatternId.of('pattern_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: 'missing-null-check',
    summary: 'Agents forget the null check on optional settings',
    type,
    member: first,
    surfaces,
  });

const surfaced = () =>
  started().joined(member('task_1'), true).joined(member('task_2'), true);

const surfacedStation = () =>
  started(member('task_1'), true, 'station')
    .joined(member('task_1'), true)
    .joined(member('task_2'), true);

const kinds = (pattern: Pattern) =>
  pattern.pullEvents().map((event) => event.kind);

const TASK_ROUTE = { kind: 'task', taskId: TaskId.of('task_fix') } as const;

describe('a pattern from corrections', () => {
  it('watches until 3 corrections on 2 tasks within 14 days', () => {
    const twoOnOne = started().joined(member('task_1'), true);

    expect(twoOnOne.state).toBe('watching');

    const threeOnOne = twoOnOne.joined(member('task_1'), true);

    expect(threeOnOne.state).toBe('watching');

    const ready = threeOnOne.joined(member('task_2'), true);

    expect(ready.state).toBe('surfaced');
    expect(kinds(ready)).toEqual(['pattern.surfaced']);
  });

  it('is about the stations its corrections were made at, most corrections first', () => {
    const at = (task: string, station: string) => ({
      ...member(task),
      stationId: StationId.of(station),
    });
    const pattern = started(at('task_1', 'station_review'))
      .joined(at('task_2', 'station_build'), true)
      .joined(at('task_3', 'station_build'), true);

    expect(pattern.stations.map((each) => each.value)).toEqual([
      'station_build',
      'station_review',
    ]);
    expect(pattern.searchedStation.value).toBe('station_build');
  });

  it('is listed once it stops watching', () => {
    expect(started().isListed).toBe(false);
    expect(surfaced().isListed).toBe(true);
    expect(surfaced().filed(TASK_ROUTE, NOW).isListed).toBe(true);
    expect(surfaced().dismissed(UserId.of('user_1'), NOW).isListed).toBe(true);
  });

  it('does not count corrections older than its window', () => {
    const old = member('task_1', at(-1 - READY_WITHIN_MS / DAY_MS));
    const pattern = started(old)
      .joined(member('task_1'), true)
      .joined(member('task_2'), true);

    expect(pattern.state).toBe('watching');
    expect(pattern.recentTally(NOW)).toEqual({ seen: 2, tasks: 2 });
  });

  it('keeps watching on a line that does not surface patterns', () => {
    const pattern = started(member('task_1'), false)
      .joined(member('task_1'), false)
      .joined(member('task_2'), false);

    expect(pattern.state).toBe('watching');
  });

  it('lets a person file it while it is still watched: it waits for the team at once, without a notice', () => {
    const watched = started().joined(member('task_2'), true);
    watched.pullEvents();

    expect(watched.state).toBe('watching');
    expect(watched.filingBlock(NOW)).toBeNull();
    expect(() => watched.ensureFileable(NOW)).not.toThrow();

    const filed = watched.filed(TASK_ROUTE, at(1));

    expect(filed.state).toBe('filed');
    expect(filed.surfacedAt).toEqual(at(1));
    expect(kinds(filed)).toEqual(['pattern.settled']);
  });

  it('lets a person ask for a station search while it is still watched, and keeps the claim', () => {
    const watched = started(member('task_1'), true, 'station');

    expect(watched.state).toBe('watching');

    const claimed = watched.claimedForSearch(at(1));

    expect(claimed.state).toBe('surfaced');
    expect(claimed.surfacedAt).toEqual(at(1));
    expect(claimed.filingBlock(at(1))).toBe('search-asked');
    expect(kinds(claimed)).toEqual([]);
    expect(claimed.filedToSearch(at(1), at(1)).state).toBe('fixing');
  });

  it('goes back to being watched when the station search it asked for does not start', () => {
    const watched = started(member('task_1'), true, 'station');
    const released = watched.claimedForSearch(at(1)).claimReleased(at(1), null);

    expect(released.state).toBe('watching');
    expect(released.surfacedAt).toBeNull();
    expect(released.searchClaimedAt).toBeNull();
    expect(kinds(released)).toEqual([]);
  });

  it('keeps when it surfaced, and files nothing once it is filed', () => {
    const ready = surfaced();
    const surfacedAt = ready.surfacedAt;
    const filed = ready.filed(TASK_ROUTE, at(1));

    expect(filed.surfacedAt).toEqual(surfacedAt);
    expect(filed.filingBlock(NOW)).toBe('not-waiting');
    expect(() => filed.filed(TASK_ROUTE, at(2))).toThrow(InvalidPatternError);
  });

  it('takes each correction once', () => {
    const first = member('task_1');
    const pattern = started(first);

    expect(pattern.joined(first, true)).toBe(pattern);
  });

  it('ranks by how far its recent corrections and tasks are past what surfaces it', () => {
    expect(surfaced().rank(NOW)).toBe(1);
    expect(surfaced().joined(member('task_3'), true).rank(NOW)).toBeCloseTo(
      (4 / 3) * (3 / 2),
    );
  });

  it('ranks an agent’s correction below a person’s, though both count toward surfacing (R11-P3-6)', () => {
    const byAgent = { ...member('task_3'), by: 'agent' as const };
    const joined = surfaced().joined(byAgent, true);

    expect(joined.recentTally(NOW)).toEqual({ seen: 4, tasks: 3 });
    expect(joined.rank(NOW)).toBeCloseTo((3.5 / 3) * (3 / 2));
  });

  it('is filed to a task and holds a slot until the fix merges', () => {
    const filed = surfaced().filed(TASK_ROUTE, NOW);

    expect(filed.state).toBe('filed');
    expect(filed.holdsSlot).toBe(true);

    const fixing = filed.merged(at(1));

    expect(fixing.state).toBe('fixing');
    expect(fixing.holdsSlot).toBe(false);
  });

  it('goes straight to fixing when routed to a search or a memory, fixed since nothing until the search’s change merges', () => {
    const routed = surfacedStation().filed({ kind: 'search' }, NOW);

    expect(routed.state).toBe('fixing');
    expect(routed.fixingSince).toBeNull();
    expect(routed.awaitsConfigChange).toBe(true);
  });

  it('is claimed for one station search at a time, and filed to it only under that claim', () => {
    const claimed = surfacedStation().claimedForSearch(NOW);

    expect(claimed.state).toBe('surfaced');
    expect(claimed.searchClaimedAt).toEqual(NOW);
    expect(() => claimed.claimedForSearch(NOW)).toThrow(
      'A pattern is filed only once, and a station search for this one is being asked for.',
    );
    expect(() => claimed.filedToSearch(at(-1), NOW)).toThrow(
      InvalidPatternError,
    );

    const filed = claimed.filedToSearch(NOW, NOW);

    expect(filed.state).toBe('fixing');
    expect(filed.route).toEqual({ kind: 'search' });
    expect(filed.searchClaimedAt).toBeNull();
    expect(kinds(filed)).toContain('pattern.settled');
  });

  it('waits for the team again once its search claim is released or ran out', () => {
    const claimed = surfacedStation().claimedForSearch(NOW);
    const released = claimed.claimReleased(NOW, null);

    expect(released.searchClaimedAt).toBeNull();
    expect(released.claimReleased(NOW, null)).toBe(released);
    expect(
      claimed.claimedForSearch(new Date(NOW.getTime() + SEARCH_CLAIM_MS))
        .searchClaimedAt,
    ).toEqual(new Date(NOW.getTime() + SEARCH_CLAIM_MS));
    expect(
      claimed.dismissed(UserId.of('user_1'), NOW).searchClaimedAt,
    ).toBeNull();
  });

  it('waits for the team again, with the reason, when its station search ends without a config change', () => {
    const fixing = surfacedStation().filed({ kind: 'search' }, NOW);
    fixing.pullEvents();

    const ended = fixing.searchEnded(
      'No candidate did better than the live config on the searched tasks.',
      at(1),
    );

    expect(ended.state).toBe('surfaced');
    expect(ended.route).toBeNull();
    expect(ended.fixingSince).toBeNull();
    expect(ended.surfacedAt).toEqual(at(1));
    expect(ended.history).toEqual({
      filed: 1,
      merged: 0,
      closed: 1,
      dismissed: 0,
    });
    expect(ended.pullEvents()).toEqual([
      expect.objectContaining({ kind: 'pattern.surfaced' }),
      expect.objectContaining({
        kind: 'pattern.search-ended',
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_build'),
        reason:
          'No candidate did better than the live config on the searched tasks.',
        at: at(1),
      }),
    ]);
    expect(ended.searchEnd).toEqual({
      at: at(1),
      comparedOn: null,
      seenTasks: null,
      handOver: null,
      reason:
        'No candidate did better than the live config on the searched tasks.',
      waitsFor: 'team',
    });
    expect(ended.claimedForSearch(at(1)).searchEnd).not.toBeNull();
    expect(ended.claimedForSearch(at(1)).searchClaimedAt).toEqual(at(1));
    expect(
      ended.claimedForSearch(at(1)).filedToSearch(at(1), at(2)).searchEnd,
    ).toBeNull();
    expect(ended.dismissed(UserId.of('user_1'), at(2)).searchEnd).toBeNull();
  });

  it('follows its search again when the search that ended took it up again (DOP-21)', () => {
    const ended = surfacedStation()
      .filed({ kind: 'search' }, NOW)
      .searchEnded('No candidate showed the pattern on fewer tasks.', at(1));
    ended.pullEvents();

    const resumed = ended.searchResumed(at(2), null);

    expect(resumed.state).toBe('fixing');
    expect(resumed.route).toEqual({ kind: 'search' });
    expect(resumed.fixingSince).toBeNull();
    expect(resumed.searchEnd).toBeNull();
    expect(resumed.awaitsConfigChange).toBe(true);
    expect(resumed.history).toEqual({
      filed: 1,
      merged: 0,
      closed: 0,
      dismissed: 0,
    });
    expect(kinds(resumed)).toEqual(['pattern.settled']);
    expect(Pattern.rehydrate(fieldsOf(resumed)).state).toBe('fixing');
    expect(surfacedStation().searchResumed(at(2), null).state).toBe('surfaced');
    for (const waitsFor of ['canary', 'retry'] as const) {
      expect(
        surfacedStation()
          .filed({ kind: 'search' }, NOW)
          .searchEnded('A replay cannot prove a fix.', at(1), waitsFor)
          .searchResumed(at(2), null).state,
      ).toBe('surfaced');
    }
    expect(ended.claimedForSearch(at(2)).searchResumed(at(2), null).state).toBe(
      'surfaced',
    );
    expect(
      ended
        .claimedForSearch(at(2))
        .searchResumed(new Date(at(2).getTime() + SEARCH_CLAIM_MS), null).state,
    ).toBe('fixing');
  });

  it('keeps the candidate its search left to a person only while it waits for the team (R11-P3-25)', () => {
    const fixing = surfacedStation().filed({ kind: 'search' }, NOW);
    const handOver = {
      searchId: 'search_1',
      candidate: 'no-checks-tool',
      evidence: 'Its best candidate, no-checks-tool, passed every other check.',
      changes: [
        {
          part: 'tool',
          name: 'checks',
          kind: 'removed' as const,
          was: null,
          now: null,
        },
      ],
    };
    const ended = (waitsFor: 'team' | 'canary') =>
      fixing.searchEnded('Left to a person.', at(1), waitsFor, null, handOver)
        .searchEnd?.handOver;

    expect(ended('team')).toEqual(handOver);
    expect(ended('canary')).toBeNull();
    expect(() =>
      fixing.searchEnded('Left to a person.', at(1), 'team', null, {
        ...handOver,
        changes: [],
      }),
    ).toThrow(
      'hands a candidate over only with its search, name, evidence and changes',
    );
  });

  it('records that it waits for a canary when replay cannot prove a fix for it', () => {
    const fixing = surfacedStation().filed({ kind: 'search' }, NOW);

    expect(
      fixing.searchEnded('A replay cannot prove a fix.', at(1), 'canary')
        .searchEnd,
    ).toEqual({
      at: at(1),
      reason: 'A replay cannot prove a fix.',
      comparedOn: null,
      seenTasks: null,
      handOver: null,
      waitsFor: 'canary',
    });
  });

  it('keeps how its search ended only while it waits for the team', () => {
    const end = {
      at: NOW,
      reason: 'The replay of the live config failed.',
      waitsFor: 'team' as const,
      comparedOn: null,
      seenTasks: null,
      handOver: null,
    };
    const waiting = surfacedStation();

    expectTypeOf<
      Extract<PatternStage, { searchEnd: unknown }>['kind']
    >().toEqualTypeOf<'surfaced'>();
    expect(
      Pattern.rehydrate({
        ...fieldsOf(waiting),
        stage: { ...waitingOf(waiting), searchEnd: end },
      }).searchEnd,
    ).toEqual(end);
  });

  it('goes back to the team after a search only from fixing by that search, and only with a reason', () => {
    const fixing = surfacedStation().filed({ kind: 'search' }, NOW);
    const byTask = surfaced().filed(TASK_ROUTE, NOW).merged(NOW);

    const waiting = surfacedStation();

    expect(waiting.searchEnded('stopped', NOW)).toBe(waiting);
    expect(byTask.searchEnded('stopped', NOW)).toBe(byTask);
    expect(() => fixing.searchEnded('  ', NOW)).toThrow(InvalidPatternError);
  });

  it('moves its corrections to the station that made the mistake, and leaves a search at the station they no longer point to (R8-22)', () => {
    const fixing = surfacedStation().filed({ kind: 'search' }, NOW);
    fixing.pullEvents();
    const [first, second] = fixing.members.map(
      (each) => each.correctionId.value,
    );
    const review = StationId.of('station_review');
    const nameOf = (stationId: StationId) =>
      stationId.equals(review) ? 'Code Review' : 'Build';
    const one = fixing.reattributed(new Map([[first, review]]), nameOf, at(1));

    expect(one.state).toBe('fixing');
    expect(one.members.map((each) => each.stationId.value)).toEqual([
      'station_review',
      'station_build',
      'station_build',
    ]);

    const moved = one.reattributed(new Map([[second, review]]), nameOf, at(1));

    expect(moved.state).toBe('surfaced');
    expect(moved.keptSearchStation).toEqual(review);
    expect(moved.searchEnd).toEqual({
      at: at(1),
      comparedOn: null,
      seenTasks: null,
      handOver: null,
      reason:
        'Its corrections are about work done at Code Review, not at Build, where it was searched.',
      waitsFor: 'team',
    });
    expect(moved.pullEvents()).toContainEqual(
      expect.objectContaining({
        kind: 'pattern.search-ended',
        stationId: StationId.of('station_build'),
      }),
    );
    expect(moved.reattributed(new Map(), nameOf, at(2))).toBe(moved);
    expect(fixing.waitsForSearchAt(StationId.of('station_build'))).toBe(true);
    expect(moved.waitsForSearchAt(StationId.of('station_build'))).toBe(false);
  });

  it('takes a change that merged at or before a search ended for one it knew, and follows only a later one', () => {
    const ended = surfacedStation()
      .filed({ kind: 'search' }, NOW)
      .searchEnded('Its corrections are about another station.', at(1));

    expect(ended.searchResumed(at(3), at(0))).toBe(ended);
    expect(ended.searchResumed(at(3), at(1))).toBe(ended);
    expect(ended.searchResumed(at(3), at(2)).awaitsConfigChange).toBe(true);
    expect(ended.searchResumed(at(3), null).awaitsConfigChange).toBe(true);
  });

  it('looks for its own search once it left the search of another pattern', () => {
    const lead = surfacedStation()
      .claimedForSearch(NOW)
      .filedToSearch(NOW, NOW);
    const own = Pattern.rehydrate({
      ...fieldsOf(surfacedStation()),
      id: PatternId.of('pattern_joined'),
    });
    const joined = own.searchJoined(lead, NOW);
    const left = joined.reattributed(
      new Map(
        joined.members.map((each) => [
          each.correctionId.value,
          StationId.of('station_review'),
        ]),
      ),
      (station) => station.value,
      at(1),
    );

    expect(joined.searchAsk).toEqual(lead.id);
    expect(left.state).toBe('surfaced');
    expect(left.searchAsk).toEqual(own.id);
  });

  it('keeps the station its search was asked for at, wherever its corrections move, until it leaves that search', () => {
    const build = StationId.of('station_build');
    const review = StationId.of('station_review');
    const movedTo = (stationId: StationId, pattern: Pattern): Pattern =>
      Array.from({ length: pattern.members.length + 1 }, (_, nth) => ({
        ...member(`task_moved_${nth}`),
        stationId,
      })).reduce((found, each) => found.joined(each, true), pattern);
    const claimed = movedTo(review, surfacedStation().claimedForSearch(NOW));

    expect(claimed.mainStation).toEqual(review);

    const searching = claimed.filedToSearch(NOW, NOW);

    expect(searching.searchedStation).toEqual(build);

    const ended = searching.searchEnded('No change was better', at(1));

    expect(ended.searchedStation).toEqual(build);
    expect(ended.stationToSearch).toEqual(review);

    const again = ended.claimedForSearch(at(2));

    expect(again.searchedStation).toEqual(review);

    const refusal = { reason: 'Not now', retryAt: at(3) };

    expect(
      again.searchRefused(at(2), refusal, at(2), build).searchedStation,
    ).toEqual(build);
    expect(again.searchFailed(at(2), at(2), build).searchedStation).toEqual(
      build,
    );
    expect(again.claimReleased(at(2), build).searchedStation).toEqual(build);
  });

  it('keeps its corrections where they are while it is being filed, or a filed task or config fix follows its station (R8-22)', () => {
    const all = (pattern: Pattern) =>
      new Map(
        pattern.members.map(
          (each) =>
            [each.correctionId.value, StationId.of('elsewhere')] as const,
        ),
      );
    const claimed = surfacedStation().claimedForSearch(NOW);
    const byTask = surfaced().filed(TASK_ROUTE, NOW);
    const merged = byTask.merged(NOW);

    for (const kept of [claimed, byTask, merged]) {
      expect(kept.reattributed(all(kept), () => 'Elsewhere', NOW)).toBe(kept);
    }
    expect(claimed.waitsForSearchAt(StationId.of('station_build'))).toBe(true);
  });

  it('says what its mistake is in, a change unless the grouper said the pull request’s text, and keeps it as it changes (R8-22b)', () => {
    const titles = Pattern.ofCorrection({
      id: PatternId.of('pattern_titles'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key: 'pr-title-off-convention',
      summary: 'The pull request title leaves out the area',
      type: 'station',
      concerns: 'pull-request',
      member: member('task_1'),
      surfaces: true,
    })
      .joined(member('task_2'), true)
      .forgot(TaskId.of('task_1'), NOW);

    expect(started().concerns).toBe('change');
    expect(titles.concerns).toBe('pull-request');
  });

  it('goes to a station search only when it is about a station config', () => {
    expect(() => surfaced().claimedForSearch(NOW)).toThrow(InvalidPatternError);
  });

  it('is filed only once it surfaced, or while it is watched', () => {
    expect(() =>
      surfaced().dismissed(UserId.of('user_1'), NOW).filed(TASK_ROUTE, NOW),
    ).toThrow(InvalidPatternError);
  });

  it('resolves after 30 quiet days of fixing', () => {
    const fixing = surfaced().filed(TASK_ROUTE, NOW).merged(NOW);

    expect(fixing.quiet(at(RESOLVED_AFTER_MS / DAY_MS - 1)).state).toBe(
      'fixing',
    );
    expect(fixing.quiet(at(RESOLVED_AFTER_MS / DAY_MS)).state).toBe('resolved');
  });

  it('reopens when a correction comes after its fix, naming the task that fixed it', () => {
    const fixing = surfaced().filed(TASK_ROUTE, NOW).merged(NOW);
    fixing.pullEvents();

    const reopened = fixing.joined(member('task_3', at(2)), true);

    expect(reopened.state).toBe('surfaced');
    expect(reopened.route).toBeNull();
    const events = reopened.pullEvents();
    expect(events.map((event) => event.kind)).toEqual([
      'pattern.surfaced',
      'pattern.reopened',
    ]);
    expect(events[1]).toMatchObject({ fixedIn: TaskId.of('task_fix') });
  });

  const REVERT = {
    by: PullRequestUrl.of('https://github.com/acme/api/pull/162'),
    reason: 'Raising the timeout hides slow tests instead of fixing them.',
  };

  it('waits for the team again with no route once a person reverts the merged fix of its task, and counts the filing as closed, not merged', () => {
    const fixing = surfaced().filed(TASK_ROUTE, NOW).merged(NOW);
    fixing.pullEvents();

    expect(fixing.history).toMatchObject({ filed: 1, merged: 1, closed: 0 });

    const reverted = fixing.fixReverted(REVERT, at(1));

    expect(reverted.state).toBe('surfaced');
    expect(reverted.route).toBeNull();
    expect(reverted.fixingSince).toBeNull();
    expect(reverted.history).toMatchObject({ filed: 1, merged: 0, closed: 1 });
    expect(reverted.fixRevert).toEqual({
      at: at(1),
      madeAt: null,
      fix: null,
      ...REVERT,
    });
    expect(reverted.pullEvents()).toEqual([
      expect.objectContaining({ kind: 'pattern.surfaced' }),
      expect.objectContaining({
        kind: 'pattern.fix-reverted',
        patternId: PatternId.of('pattern_1'),
        teamId: TeamId.of('team_1'),
        revertedBy: REVERT.by,
        reason: REVERT.reason,
        at: at(1),
      }),
    ]);
  });

  it('takes a revert without a reason, or with only blanks, as one that does not say why', () => {
    const fixing = surfaced().filed(TASK_ROUTE, NOW).merged(NOW);

    expect(
      fixing.fixReverted({ by: REVERT.by, reason: '  ' }, at(1)).fixRevert
        ?.reason,
    ).toBeNull();
    expect(
      fixing.fixReverted({ by: REVERT.by, reason: null }, at(1)).fixRevert
        ?.reason,
    ).toBeNull();
  });

  it('goes back to the team when the revert comes before Spotlight followed the merge, or after the fix resolved', () => {
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const early = filed.fixReverted(REVERT, at(1));

    expect(early.state).toBe('surfaced');
    expect(early.history).toMatchObject({ filed: 1, merged: 0, closed: 1 });
    expect(early.followed([{ merged: true, closed: true }], at(2))).toBe(early);

    const resolved = filed.merged(NOW).quiet(at(RESOLVED_AFTER_MS / DAY_MS));

    expect(resolved.state).toBe('resolved');
    expect(resolved.fixReverted(REVERT, at(40)).state).toBe('surfaced');
  });

  it('keeps why a person dismissed it, trimmed, and nothing for a blank reason', () => {
    const by = UserId.of('user_1');

    expect(
      surfaced().dismissed(by, NOW, '  Seeded by the test  ').dismissal,
    ).toMatchObject({ by, at: NOW, reason: 'Seeded by the test' });
    expect(surfaced().dismissed(by, NOW, '   ').dismissal?.reason).toBeNull();
    expect(surfaced().dismissed(by, NOW).dismissal?.reason).toBeNull();
    expect(() => surfaced().dismissed(by, NOW, 'x'.repeat(501))).toThrow(
      InvalidPatternError,
    );
  });

  it('hears a revert only while a task fixes it', () => {
    const waiting = surfaced();
    const dismissed = surfaced().dismissed(UserId.of('user_1'), NOW);
    const bySearch = surfacedStation().filed({ kind: 'search' }, NOW);
    const reverted = surfaced()
      .filed(TASK_ROUTE, NOW)
      .merged(NOW)
      .fixReverted(REVERT, at(1));

    expect(waiting.fixReverted(REVERT, at(1))).toBe(waiting);
    expect(dismissed.fixReverted(REVERT, at(1))).toBe(dismissed);
    expect(bySearch.fixReverted(REVERT, at(1))).toBe(bySearch);
    expect(reverted.fixReverted(REVERT, at(2))).toBe(reverted);
  });

  it('keeps how its fix was reverted only while it waits for the team, and leaves the next filing to the team', () => {
    const reverted = surfaced()
      .filed(TASK_ROUTE, NOW)
      .merged(NOW)
      .fixReverted(REVERT, at(1));

    expect(surfaced().filesAutomatically).toBe(true);
    expect(reverted.filesAutomatically).toBe(false);
    expect(reverted.joined(member('task_3', at(2)), true).fixRevert).toEqual(
      reverted.fixRevert,
    );
    expect(reverted.filed(TASK_ROUTE, at(2)).fixRevert).toBeNull();
    expect(reverted.dismissed(UserId.of('user_1'), at(2)).fixRevert).toBeNull();
    expectTypeOf<
      Extract<PatternStage, { fixRevert: unknown }>['kind']
    >().toEqualTypeOf<'surfaced'>();
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(reverted),
        stage: {
          ...waitingOf(reverted),
          fixRevert: {
            at: NOW,
            madeAt: null,
            by: null,
            reason: null,
            fix: null,
          },
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(Pattern.rehydrate(fieldsOf(reverted)).fixRevert).toEqual(
      reverted.fixRevert,
    );
  });

  it('keeps the pull request of the reverted fix when the revert names it', () => {
    const fix = PullRequestUrl.of('https://github.com/acme/api/pull/155');
    const reverted = surfaced()
      .filed(TASK_ROUTE, NOW)
      .merged(NOW)
      .fixReverted({ ...REVERT, fix }, at(1));

    expect(reverted.fixRevert?.fix).toEqual(fix);
    expect(
      surfaced().filed(TASK_ROUTE, NOW).merged(NOW).fixReverted(REVERT, at(1))
        .fixRevert?.fix,
    ).toBeNull();
    expect(Pattern.rehydrate(fieldsOf(reverted)).fixRevert?.fix).toEqual(fix);
  });

  const urlOf = (number: number) =>
    PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`);

  // The task of the fix, with when each of its pull requests merged; null while it is open.
  const taskWith = (merges: Readonly<Record<number, Date | null>>) => ({
    id: TaskId.of('task_fix'),
    pullRequests: Object.entries(merges).map(([number, mergedAt]) => ({
      url: urlOf(Number(number)),
      merged: mergedAt !== null,
      closed: mergedAt !== null,
      mergedAt,
    })),
  });

  // The fix in #155 merged at the start, and #162 reverted it a day later. Heard half a day after that.
  const TASK_REVERT = { ...REVERT, fix: urlOf(155), madeAt: at(1) };
  const fixedByTask = () => surfaced().filed(TASK_ROUTE, NOW).merged(NOW);
  const sentBack = () => fixedByTask().fixReverted(TASK_REVERT, at(1.5));

  it('counts as fix merged, being checked, once its task lands the reverted fix again with another pull request', () => {
    const waiting = sentBack();
    waiting.pullEvents();

    expect(waiting.landedAgain(taskWith({ 155: NOW }), at(3))).toBe(waiting);
    expect(waiting.landedAgain(taskWith({ 155: NOW, 170: null }), at(3))).toBe(
      waiting,
    );

    const again = waiting.landedAgain(
      taskWith({ 155: NOW, 170: at(2) }),
      at(3),
      ['line/prompt.md'],
    );

    expect(again.state).toBe('fixing');
    expect(again.route).toEqual(TASK_ROUTE);
    expect(again.fixingSince).toEqual(at(2));
    expect(again.configFix).toMatchObject({
      mergedAt: at(2),
      files: ['line/prompt.md'],
    });
    expect(again.fixRevert).toBeNull();
    expect(again.history).toMatchObject({ filed: 1, merged: 1, closed: 0 });
    expect(again.pullEvents()).toEqual([
      expect.objectContaining({ kind: 'pattern.settled', state: 'filed' }),
      expect.objectContaining({
        kind: 'pattern.revert-over',
        revertedAt: at(1),
      }),
    ]);
    expect(Pattern.rehydrate(fieldsOf(again)).fixingSince).toEqual(at(2));
    expect(again.joined(member('task_9', at(4)), true).state).toBe('surfaced');
  });

  it('stays with the team when nothing shows that the other pull request merged after the revert', () => {
    const waiting = sentBack();

    for (const merged of [at(0.5), at(1)]) {
      expect(
        waiting.landedAgain(taskWith({ 155: NOW, 170: merged }), at(3)),
      ).toBe(waiting);
    }

    const { pullRequests, ...task } = taskWith({ 155: NOW, 170: at(2) });
    const undated = pullRequests.map((each) => ({ ...each, mergedAt: null }));

    expect(waiting.landedAgain({ ...task, pullRequests: undated }, at(3))).toBe(
      waiting,
    );
    expect(
      waiting.landedAgain(
        { ...task, pullRequests: pullRequests.slice(1) },
        at(3),
      ),
    ).toBe(waiting);
  });

  it('moves no more once a person decided about it after the revert', () => {
    const landed = taskWith({ 155: NOW, 170: at(2) });
    const elsewhere = { kind: 'task', taskId: TaskId.of('task_2') } as const;

    for (const decided of [
      sentBack().dismissed(UserId.of('user_1'), at(1.6)),
      sentBack().filed(elsewhere, at(1.6)),
      sentBack().filed(elsewhere, at(1.6)).merged(at(1.7)),
    ]) {
      expect(decided.landedAgain(landed, at(3))).toBe(decided);
      expect(decided.taskFixReverted(TASK_REVERT, landed, at(3))).toBe(decided);
    }
  });

  it('checks the fix that landed again from its merge when it hears the revert only later, wherever it was', () => {
    const landed = taskWith({ 155: NOW, 170: at(2) });
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const closed = filed.followed([{ merged: false, closed: true }], at(0.1));
    const resolved = fixedByTask().quiet(at(RESOLVED_AFTER_MS / DAY_MS));

    for (const late of [filed, closed, fixedByTask(), resolved]) {
      late.pullEvents();
      const heard = late.taskFixReverted(TASK_REVERT, landed, at(40));

      expect(heard.state).toBe('fixing');
      expect(heard.fixingSince).toEqual(at(2));
      expect(heard.history).toMatchObject({ filed: 1, merged: 1, closed: 0 });
      expect(kinds(heard)).not.toContain('pattern.surfaced');
      expect(heard.taskFixReverted(TASK_REVERT, landed, at(41))).toBe(heard);
    }
  });

  it('goes back to the team at the revert of the fix that landed again, as at the first, and at one in the same moment as the merge', () => {
    const task = taskWith({ 155: NOW, 170: at(2) });
    const second = {
      by: urlOf(171),
      reason: null,
      fix: urlOf(170),
      madeAt: at(3),
    };
    const again = sentBack().landedAgain(task, at(2.5));
    const twice = again.taskFixReverted(second, task, at(3));

    expect(twice.state).toBe('surfaced');
    expect(twice.fixRevert).toEqual({ ...second, at: at(3) });
    expect(twice.history).toMatchObject({ filed: 1, merged: 0, closed: 1 });
    expect(twice.taskFixReverted(TASK_REVERT, task, at(4))).toBe(twice);
    expect(
      again.taskFixReverted({ ...second, madeAt: at(2) }, task, at(3)).state,
    ).toBe('surfaced');
    expect(
      twice.landedAgain(taskWith({ 155: NOW, 170: at(2), 180: at(5) }), at(6))
        .fixingSince,
    ).toEqual(at(5));

    // The second revert heard before Spotlight heard that the fix landed again.
    const early = sentBack();
    early.pullEvents();
    const known = early.taskFixReverted(second, task, at(3));

    expect(known.fixRevert).toEqual({ ...second, at: at(3) });
    expect(known.history).toEqual(twice.history);
    expect(kinds(known)).toEqual([
      'pattern.revert-over',
      'pattern.fix-reverted',
    ]);
    expect(known.landedAgain(task, at(4))).toBe(known);
  });

  it('leaves the files of the reverted fix out of the config it checks, also when it hears the revert after the new fix', () => {
    const landed = taskWith({ 155: NOW, 170: at(2) });
    const both = surfaced()
      .filed(TASK_ROUTE, NOW)
      .followed(landed.pullRequests, at(3), ['old.md', 'new.md']);
    const heard = both.taskFixReverted(TASK_REVERT, landed, at(4), ['new.md']);

    expect(heard.fixingSince).toEqual(at(2));
    expect(heard.configFix).toEqual({ ...both.configFix, files: ['new.md'] });
    expect(heard.taskFixReverted(TASK_REVERT, landed, at(5), ['new.md'])).toBe(
      heard,
    );
    expect(
      both.taskFixReverted(TASK_REVERT, landed, at(4), []).configFix,
    ).toBeNull();
  });

  it('keeps the files whose config it checks when nobody knows which files the new fix changed', () => {
    const landed = taskWith({ 155: NOW, 170: at(2) });
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const later = filed.followed(landed.pullRequests, at(3), ['line.md']);
    const first = filed.merged(NOW, ['line.md']);

    expect(later.taskFixReverted(TASK_REVERT, landed, at(4), null)).toBe(later);
    expect(
      first.taskFixReverted(TASK_REVERT, landed, at(4), null).configFix,
    ).toEqual({ ...first.configFix, mergedAt: at(2) });
  });

  it('stays with the team when nothing says when the fix was reverted, until something does', () => {
    const undated = { ...TASK_REVERT, madeAt: null };
    const landed = taskWith({ 155: NOW, 170: at(2) });
    const waiting = fixedByTask().taskFixReverted(undated, landed, at(3));

    expect(waiting.state).toBe('surfaced');
    expect(waiting.fixRevert).toMatchObject({ at: at(3), madeAt: null });
    expect(waiting.landedAgain(landed, at(4))).toBe(waiting);
    expect(waiting.taskFixReverted(TASK_REVERT, landed, at(4))).toBe(waiting);
    expect(waiting.landedAgain(landed, at(4), [], at(1)).fixingSince).toEqual(
      at(2),
    );

    // One heard at no known time counts as the last.
    const second = sentBack().taskFixReverted(
      { ...undated, by: urlOf(171), fix: urlOf(170) },
      landed,
      at(4),
    );
    expect(second.fixRevert).toMatchObject({ by: urlOf(171), madeAt: null });
    expect(second.fixRevert?.at).toEqual(second.surfacedAt);
  });

  it('goes back to the team at the revert of a late merge, also when it hears the revert first', () => {
    const closed = surfaced()
      .filed(TASK_ROUTE, NOW)
      .followed([{ merged: false, closed: true }], at(0.1));
    const merged = taskWith({ 155: at(0.5) });
    const first = closed.taskFixReverted(TASK_REVERT, merged, at(2));
    const after = closed
      .followed(merged.pullRequests, at(2))
      .taskFixReverted(TASK_REVERT, merged, at(2));

    expect(first.state).toBe('surfaced');
    expect(first.fixRevert).toEqual(after.fixRevert);
    expect(first.history).toEqual(after.history);
  });

  // The correction that the revert left on the task of the fix.
  const correctionOf = (revert: { readonly madeAt: Date }) => ({
    ...member('task_fix', revert.madeAt),
    revert: true,
  });

  it('says the same of a revert whose correction it takes in first, wherever it was', () => {
    const merged = taskWith({ 155: NOW });
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const resolved = fixedByTask().quiet(at(RESOLVED_AFTER_MS / DAY_MS));
    const closed = filed.followed([{ merged: false, closed: true }], at(0.1));

    for (const before of [filed, fixedByTask(), resolved, closed]) {
      before.pullEvents();
      const sorted = before.joined(correctionOf(TASK_REVERT), true);
      const unsorted = before.taskFixReverted(TASK_REVERT, merged, at(40));
      const reverted = sorted.taskFixReverted(TASK_REVERT, merged, at(40));

      expect(sorted.state).toBe(before.state);
      expect(sorted.members).toHaveLength(before.members.length + 1);
      expect(kinds(sorted)).toEqual([]);
      expect(reverted.stage).toEqual(unsorted.stage);
      expect(reverted.fixRevert).toEqual({ ...TASK_REVERT, at: at(1) });
      expect(reverted.history).toMatchObject({
        filed: 1,
        merged: 0,
        closed: 1,
      });
      expect(reverted.filesAutomatically).toBe(false);
      expect(kinds(reverted)).toEqual(kinds(unsorted));
      expect(reverted.taskFixReverted(TASK_REVERT, merged, at(41))).toBe(
        reverted,
      );
    }
  });

  it('follows the merge of its fix as ever when the correction of the revert is there already', () => {
    const early = surfaced()
      .filed(TASK_ROUTE, NOW)
      .joined(correctionOf(TASK_REVERT), true);

    expect(early.merged(NOW).state).toBe('fixing');
    expect(
      early.joined(member('task_fix', at(2)), true).merged(NOW).state,
    ).toBe('surfaced');
  });

  it('is checked from the merge of the fix that landed again, also when it took in the correction of the revert first', () => {
    const landed = taskWith({ 155: NOW, 170: at(2) });
    const heard = fixedByTask()
      .joined(correctionOf(TASK_REVERT), true)
      .taskFixReverted(TASK_REVERT, landed, at(3));

    expect(heard.state).toBe('fixing');
    expect(heard.fixingSince).toEqual(at(2));
  });

  it('takes in the correction of a revert as part of another pattern, and does not open again on it', () => {
    const other = () =>
      Pattern.ofCorrection({
        id: PatternId.of('pattern_2'),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        lineId: LineId.of('line_1'),
        key: 'settings-unchecked',
        summary: 'Agents read a setting without checking it',
        type: 'codebase',
        member: correctionOf(TASK_REVERT),
        surfaces: true,
      });
    const past = at(DISMISSED_FOR_MS / DAY_MS + 1);
    // One correction more after its dismissal ends would bring it back.
    const closed = surfaced()
      .filed(TASK_ROUTE, NOW)
      .followed([{ merged: false, closed: true }], at(0.1))
      .joined(member('task_3', at(DISMISSED_FOR_MS / DAY_MS - 1)), true)
      .joined(member('task_4', at(DISMISSED_FOR_MS / DAY_MS - 1)), true);
    const corrected = other().joined(member('task_5', past), true);

    expect(fixedByTask().absorbed(other(), at(2), true).state).toBe('fixing');
    expect(fixedByTask().absorbed(corrected, past, true).state).toBe(
      'surfaced',
    );
    expect(closed.joined(member('task_5', past), true).state).toBe('surfaced');
    expect(
      closed.joined({ ...correctionOf(TASK_REVERT), at: past }, true).state,
    ).toBe('dismissed');
    expect(closed.absorbed(corrected, past, true).state).toBe('surfaced');
    expect(
      closed.joined({ ...member('task_5', past), revert: true }, true).state,
    ).toBe('surfaced');
    const recent = Pattern.rehydrate({
      ...fieldsOf(other()),
      evidence: {
        source: 'corrections',
        members: [{ ...correctionOf(TASK_REVERT), at: past }],
        historyCheck: null,
      },
    });
    expect(closed.absorbed(recent, past, true).state).toBe('dismissed');
  });

  it('names the revert of its fix also when it had come back already, as when a person says what broke first', () => {
    const task = taskWith({ 155: NOW });
    const broke = fixedByTask().joined(member('task_fix', at(0.5)), true);
    broke.pullEvents();

    expect(broke.cameBackAfter).toEqual(TASK_ROUTE.taskId);
    expect(broke.filesAutomatically).toBe(true);
    expect(broke.history).toMatchObject({ filed: 1, merged: 1, closed: 0 });
    expect(Pattern.rehydrate(fieldsOf(broke)).cameBackAfter).toEqual(
      TASK_ROUTE.taskId,
    );

    const heard = broke
      .joined(correctionOf(TASK_REVERT), true)
      .taskFixReverted(TASK_REVERT, task, at(2));

    expect(heard.state).toBe('surfaced');
    expect(heard.surfacedAt).toEqual(at(0.5));
    expect(heard.fixRevert).toEqual({ ...TASK_REVERT, at: at(1) });
    expect(heard.filesAutomatically).toBe(false);
    expect(heard.history).toMatchObject({ filed: 1, merged: 0, closed: 1 });
    expect(kinds(heard)).toEqual(['pattern.fix-reverted']);
    expect(heard.taskFixReverted(TASK_REVERT, task, at(3))).toBe(heard);
    expect(
      heard.landedAgain(taskWith({ 155: NOW, 170: at(2) }), at(3)).fixingSince,
    ).toEqual(at(2));

    // At no known time, it counts from when the pattern came back.
    expect(
      broke.taskFixReverted({ ...TASK_REVERT, madeAt: null }, task, at(2))
        .fixRevert,
    ).toMatchObject({ at: at(0.5), madeAt: null });
  });

  it('takes a revert that is only found recorded for one of its fix while it is sure that it undid that fix', () => {
    const forgotten = { ...TASK_REVERT, madeAt: null };
    // As an old correction says it, without what it undid.
    const unnamed = { ...forgotten, fix: null };
    const alone = taskWith({ 155: NOW });
    const landed = taskWith({ 155: NOW, 170: at(2) });
    const cameBack = fixedByTask().joined(member('task_fix', at(3)), true);
    const again = surfaced().filed(TASK_ROUTE, NOW).merged(at(2));

    for (const [pattern, task, revert, left] of [
      [fixedByTask(), alone, forgotten, false],
      [fixedByTask(), alone, TASK_REVERT, false],
      [cameBack, alone, forgotten, false],
      [cameBack, alone, TASK_REVERT, false],
      // Still checked since the merge that was reverted.
      [fixedByTask(), landed, forgotten, false],
      [again, landed, forgotten, true],
      [fixedByTask(), landed, unnamed, true],
      [fixedByTask(), alone, unnamed, false],
      [fixedByTask().quiet(at(31)), landed, forgotten, true],
      [cameBack, landed, forgotten, true],
      [cameBack, landed, TASK_REVERT, true],
    ] as const) {
      expect(pattern.leavesRecordedRevert(task, revert, at(40))).toBe(left);
    }
  });

  it('says a revert once, also when it is heard again without the time it was made', () => {
    const waiting = sentBack();

    expect(
      waiting.taskFixReverted(
        { ...TASK_REVERT, madeAt: null },
        taskWith({ 155: NOW }),
        at(3),
      ),
    ).toBe(waiting);
  });

  it('counts the fix that landed again after it had come back, unless it came back after that one', () => {
    const landed = taskWith({ 155: NOW, 170: at(2) });
    const cameBackAt = (days: number) =>
      fixedByTask().joined(member('task_fix', at(days)), true);
    const before = cameBackAt(0.5).taskFixReverted(TASK_REVERT, landed, at(4));
    const after = cameBackAt(3);

    expect(before.state).toBe('fixing');
    expect(before.fixingSince).toEqual(at(2));
    expect(before.history).toMatchObject({ filed: 1, merged: 1, closed: 0 });
    expect(after.taskFixReverted(TASK_REVERT, landed, at(4))).toBe(after);

    // Whatever the task has open or merged since.
    for (const more of [null, at(3.5)]) {
      const task = taskWith({ 155: NOW, 170: at(2), 180: more });

      expect(after.taskFixReverted(TASK_REVERT, task, at(4))).toBe(after);
    }
  });

  it('forgets the fix it came back after once it is filed again, dismissed, or its task is deleted', () => {
    const task = taskWith({ 155: NOW });
    const elsewhere = { kind: 'task', taskId: TaskId.of('task_2') } as const;
    const broke = fixedByTask().joined(member('task_fix', at(0.5)), true);

    for (const left of [
      broke.filed(elsewhere, at(0.6)),
      broke.filed(elsewhere, at(0.6)).merged(at(0.7)),
      broke.dismissed(UserId.of('user_1'), at(0.6)),
      broke.keptTaskLeft(),
    ]) {
      expect(left.taskFixReverted(TASK_REVERT, task, at(2))).toBe(left);
    }
    expect(
      broke.taskFixReverted(
        TASK_REVERT,
        { ...task, id: elsewhere.taskId },
        at(2),
      ),
    ).toBe(broke);
  });

  it('is left to the team by a revert once a search that was asked for it was cut off or refused, which a person can ask for then', () => {
    const task = taskWith({ 155: NOW });
    const broke = fixedByTask().joined(member('task_fix', at(0.5)), true);
    const asStation = (over: Partial<ReturnType<typeof waitingOf>>) =>
      Pattern.rehydrate({
        ...fieldsOf(broke),
        type: 'station',
        stage: { ...waitingOf(broke), ...over },
      });
    const claimedAt = at(0.6);
    const claimed = asStation({ searchClaimedAt: claimedAt });
    const cutOff = new Date(claimedAt.getTime() + SEARCH_CLAIM_MS);

    expect(
      claimed.taskFixReverted(
        TASK_REVERT,
        task,
        new Date(cutOff.getTime() - 1),
      ),
    ).toBe(claimed);

    for (const [waiting, now] of [
      [claimed, cutOff],
      [
        asStation({
          searchRefusal: { at: claimedAt, reason: 'Not now', retryAt: at(9) },
        }),
        at(2),
      ],
      [asStation({ searchFailedAt: claimedAt }), at(2)],
    ] as const) {
      const reverted = waiting.taskFixReverted(TASK_REVERT, task, now);

      expect(reverted.fixRevert?.fix).toEqual(TASK_REVERT.fix);
      expect(waitingOf(reverted)).toMatchObject({
        searchClaimedAt: null,
        searchRefusal: null,
        searchFailedAt: null,
      });
      expect(reverted.searchesAutomatically(at(20))).toBe(false);
      expect(reverted.claimedForSearch(at(20), true).searchClaimedAt).toEqual(
        at(20),
      );
    }
  });

  it('is left as it is by a revert when it is about how the team works by now, as no task fixes that', () => {
    const broke = fixedByTask().joined(member('task_fix', at(0.5)), true);
    const ofProcess = Pattern.rehydrate({
      ...fieldsOf(broke),
      type: 'process',
    });

    expect(
      ofProcess.taskFixReverted(TASK_REVERT, taskWith({ 155: NOW }), at(2)),
    ).toBe(ofProcess);
  });

  it('keeps what a pattern folded into it was made of when that is only the revert of its fix', () => {
    const closed = surfaced()
      .filed(TASK_ROUTE, NOW)
      .followed([{ merged: false, closed: true }], at(0.1));
    const folded = started(correctionOf(TASK_REVERT));
    const other = Pattern.rehydrate({
      ...fieldsOf(folded),
      id: PatternId.of('pattern_2'),
    });

    for (const pattern of [closed, fixedByTask()]) {
      const joined = pattern.absorbed(other, at(2), true);

      expect(joined.state).toBe(pattern.state);
      expect(joined.members).toHaveLength(pattern.members.length + 1);
      expect(joined.merges).toHaveLength(1);
    }
  });

  it('comes back at the revert of another task than that of its fix, and at any other correction of its own', () => {
    expect(
      fixedByTask().joined(
        { ...correctionOf(TASK_REVERT), taskId: TaskId.of('t') },
        true,
      ).state,
    ).toBe('surfaced');
    expect(fixedByTask().joined(member('task_fix', at(1)), true).state).toBe(
      'surfaced',
    );
  });

  it('leaves what a person decided about it when the revert is heard after its correction', () => {
    const task = taskWith({ 155: NOW });
    const elsewhere = { kind: 'task', taskId: TaskId.of('task_2') } as const;
    const sorted = fixedByTask()
      .joined(correctionOf(TASK_REVERT), true)
      .taskFixReverted(TASK_REVERT, task, at(1.5));

    for (const decided of [
      sorted.dismissed(UserId.of('user_1'), at(1.6)),
      sorted.filed(elsewhere, at(1.6)),
      sorted.filed(elsewhere, at(1.6)).merged(at(1.7)),
    ]) {
      expect(decided.taskFixReverted(TASK_REVERT, task, at(3))).toBe(decided);
    }
  });

  it('is dismissed when its filed task is deleted', () => {
    const abandoned = surfaced().filed(TASK_ROUTE, NOW).abandoned(at(1));

    expect(abandoned.state).toBe('dismissed');
    expect(abandoned.dismissal?.by).toBeNull();
  });

  it('is fixed after all when a pull request of its task merges once all had closed', () => {
    const closed = { merged: false, closed: true };
    const open = { merged: false, closed: false };
    const merged = { merged: true, closed: true, mergedAt: at(4) };
    const dismissed = surfaced()
      .filed(TASK_ROUTE, NOW)
      .followed([closed], at(1));

    expect(dismissed.closedTask).toEqual(TaskId.of('task_fix'));
    expect([dismissed.fixedIn, dismissed.route]).toEqual([null, null]);
    expect(dismissed.holdsSlot).toBe(false);
    expect(dismissed.followed([open], at(3))).toBe(dismissed);

    const fixing = dismissed.followed([closed, merged], at(5));

    expect(fixing.state).toBe('fixing');
    expect(fixing.fixedIn).toEqual(TaskId.of('task_fix'));
    expect(fixing.fixingSince).toEqual(at(4));
    expect(fixing.history).toMatchObject({ filed: 1, merged: 1, closed: 0 });
    expect(Pattern.rehydrate(fieldsOf(dismissed)).closedTask).toEqual(
      dismissed.closedTask,
    );
  });

  it('stays dismissed at a late merge when a person dismissed it, or its task was deleted', () => {
    const merged = [{ merged: true, closed: true }];
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const closed = filed.followed([{ merged: false, closed: true }], at(1));

    for (const each of [
      filed.dismissed(UserId.of('user_1'), at(1)),
      filed.abandoned(at(1)),
      closed.abandoned(at(2)),
      closed.keptTaskLeft(),
    ]) {
      expect(each.followed(merged, at(3))).toBe(each);
      expect(each.state).toBe('dismissed');
    }
  });

  it('ignores a late merge once it came back from its dismissal', () => {
    const back = [2, 3, 4, 5, 6, 7].reduce(
      (pattern, day) => pattern.joined(member(`task_${day}`, at(day)), true),
      surfaced()
        .filed(TASK_ROUTE, NOW)
        .followed([{ merged: false, closed: true }], at(1)),
    );

    expect(back.state).toBe('surfaced');
    expect(back.followed([{ merged: true, closed: true }], at(8))).toBe(back);
  });

  it('stays dismissed until twice the evidence or the window passed', () => {
    const dismissed = surfaced().dismissed(UserId.of('user_1'), NOW);

    expect(dismissed.dismissal?.until).toEqual(
      new Date(NOW.getTime() + DISMISSED_FOR_MS),
    );

    const three = [1, 2, 3].reduce(
      (pattern, day) => pattern.joined(member(`task_${day}`, at(day)), true),
      dismissed,
    );

    expect(three.state).toBe('dismissed');

    const six = [4, 5, 6].reduce(
      (pattern, day) => pattern.joined(member(`task_${day}`, at(day)), true),
      three,
    );

    expect(six.state).toBe('surfaced');
    expect(six.dismissal).toBeNull();
  });

  it('comes back once the dismissal ends and it is ready again', () => {
    const dismissed = surfaced().dismissed(UserId.of('user_1'), NOW);
    const later = DISMISSED_FOR_MS / DAY_MS + 1;
    const back = [0, 1, 2].reduce(
      (pattern, offset) =>
        pattern.joined(member(`task_${offset % 2}`, at(later + offset)), true),
      dismissed,
    );

    expect(back.state).toBe('surfaced');
  });

  it('is dismissed only while it waits for the team or its maintenance task', () => {
    expect(() =>
      surfaced()
        .filed(TASK_ROUTE, NOW)
        .merged(NOW)
        .dismissed(UserId.of('user_1'), NOW),
    ).toThrow(InvalidPatternError);
  });

  it('is dismissed with its maintenance task by a person, with why, freeing the slot and letting go of the task (DOP-39)', () => {
    const by = UserId.of('user_1');
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const dismissed = filed.dismissed(by, at(1), '  Not worth a task  ');

    expect(dismissed).toMatchObject({
      state: 'dismissed',
      holdsSlot: false,
      fixedIn: null,
      dismissal: { by, at: at(1), reason: 'Not worth a task' },
    });
    expect(dismissed.history).toMatchObject({ dismissed: 1 });
    expect(kinds(dismissed)).toContain('pattern.slot-freed');
    expect(dismissed.taskCompleted([], at(2), null)).toBe(dismissed);
    expect(dismissed.abandoned(at(2))).toBe(dismissed);
  });

  it('keeps a history check of its own corrections once filed', () => {
    const pattern = surfaced();
    const ownId = pattern.members[0].correctionId;
    const filed = pattern.filed(TASK_ROUTE, NOW);
    const check = HistoryCheck.of({
      command: 'npm run lint',
      at: NOW,
      results: [
        {
          correctionId: ownId,
          outcome: 'caught',
          paths: ['a.ts'],
          pathsOmitted: 0,
        },
      ],
    });

    expect(filed.checked(check).historyCheck?.tally).toEqual({
      caught: 1,
      missed: 0,
      tooWide: 0,
      notCheckable: 0,
    });
    expect(() =>
      filed.checked(
        HistoryCheck.of({
          command: 'npm run lint',
          at: NOW,
          results: [
            {
              correctionId: CorrectionId.of('elsewhere'),
              outcome: 'caught',
              paths: [],
              pathsOmitted: 0,
            },
          ],
        }),
      ),
    ).toThrow(InvalidPatternError);
    expect(() => pattern.checked(check)).toThrow(InvalidPatternError);
  });

  it('takes a replay’s check of the corrections it had then, in any state, without keeping it', () => {
    const later = member('task_3', at(2));
    const pattern = surfaced().joined(later, true);
    const check = (correctionId: CorrectionId) =>
      HistoryCheck.of({
        command: 'npm run lint',
        at: NOW,
        results: [
          { correctionId, outcome: 'caught', paths: [], pathsOmitted: 0 },
        ],
      });

    expect(() =>
      pattern.assertReplayCheck(check(pattern.members[0].correctionId), at(1)),
    ).not.toThrow();
    expect(pattern.historyCheck).toBeNull();
    expect(pattern.membersAsOf(at(1))).toHaveLength(3);
    expect(() =>
      pattern.assertReplayCheck(check(later.correctionId), at(1)),
    ).toThrow(InvalidPatternError);
    expect(() =>
      pattern.assertReplayCheck(check(CorrectionId.of('elsewhere')), at(3)),
    ).toThrow(InvalidPatternError);
  });

  it('only adds a correction made before its fix, and reopens for one made after', () => {
    const fixing = surfaced().filed(TASK_ROUTE, at(5)).merged(at(5));
    const resolved = fixing.quiet(at(5 + RESOLVED_AFTER_MS / DAY_MS));

    for (const pattern of [fixing, resolved]) {
      pattern.pullEvents();
      const late = pattern.joined(member('task_3', at(4)), true);

      expect(late.state).toBe(pattern.state);
      expect(late.members).toHaveLength(pattern.members.length + 1);
      expect(late.pullEvents()).toEqual([]);
      expect(pattern.joined(member('task_4', at(400)), true).state).toBe(
        'surfaced',
      );
    }
  });

  it('drops its history check when it surfaces again', () => {
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const checked = filed.checked(
      HistoryCheck.of({
        command: 'npm run lint',
        at: NOW,
        results: [
          {
            correctionId: filed.members[0].correctionId,
            outcome: 'caught',
            paths: ['a.ts'],
            pathsOmitted: 0,
          },
        ],
      }),
    );
    const reopened = checked.merged(NOW).joined(member('task_3', at(2)), true);

    expect(reopened.state).toBe('surfaced');
    expect(reopened.historyCheck).toBeNull();
  });

  it('follows a fix through only once every pull request of its task ended', () => {
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const open = { merged: false, closed: false };
    const merged = { merged: true, closed: true };
    const closed = { merged: false, closed: true };

    expect(filed.followed([merged, open], NOW).state).toBe('filed');
    expect(filed.followed([], NOW).state).toBe('filed');
    expect(filed.followed([merged, closed], NOW).state).toBe('fixing');
    expect(filed.followed([closed, closed], NOW).state).toBe('dismissed');
  });

  it('counts its fix from the last merge of its task, however late Spotlight follows it', () => {
    const followed = surfaced()
      .filed(TASK_ROUTE, NOW)
      .followed(
        [
          { merged: true, closed: true, mergedAt: at(3) },
          { merged: true, closed: true, mergedAt: at(2) },
          { merged: false, closed: true, mergedAt: null },
        ],
        at(20),
        ['delivery.tf'],
      );

    expect(followed.fixingSince).toEqual(at(3));
    expect(followed.configFix?.mergedAt).toEqual(at(3));
  });

  it('opens again on a correction made after its fix merged, though Spotlight followed the merge only later', () => {
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const followed = (corrected: Date) =>
      filed
        .joined(member('task_9', corrected), true)
        .followed([{ merged: true, closed: true, mergedAt: at(3) }], at(20));
    const again = followed(at(5));

    expect([again.state, again.surfacedAt]).toEqual(['surfaced', at(5)]);
    expect(again.pullEvents()).toContainEqual(
      expect.objectContaining({ kind: 'pattern.reopened' }),
    );
    expect(followed(at(3)).state).toBe('fixing');
  });

  it('watches a fix made without a pull request once its task completed, and frees its slot', () => {
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const fixing = filed.taskCompleted([], at(1), null);

    expect(filed.holdsSlot).toBe(true);
    expect(fixing.state).toBe('fixing');
    expect(fixing.fixingSince).toEqual(at(1));
    expect(fixing.holdsSlot).toBe(false);
    expect(fixing.configFix).toBeNull();
    expect(fixing.history.merged).toBe(1);
    expect(Pattern.rehydrate(fieldsOf(fixing)).state).toBe('fixing');
    expect(
      filed.taskCompleted([{ merged: true, closed: true }], at(1), null),
    ).toBe(filed);
    expect(fixing.taskCompleted([], at(2), null)).toBe(fixing);
    expect(surfaced().taskCompleted([], at(1), null).state).toBe('surfaced');
  });

  it('checks the station took a config applied by hand before its task completed', () => {
    const fixing = surfaced()
      .filed(TASK_ROUTE, NOW)
      .taskCompleted([], at(2), at(1));

    expect(fixing.configFix).toEqual({
      mergedAt: at(1),
      files: null,
      unappliedAt: null,
      unappliedParts: null,
    });
    expect(fixing.checksConfigFix).toBe(true);
    expect(Pattern.rehydrate(fieldsOf(fixing)).configFix?.mergedAt).toEqual(
      at(1),
    );
  });

  it('withdraws a pattern whose every correction came from a deleted task', () => {
    const pattern = surfaced();
    pattern.pullEvents();
    const forgot = [
      ...new Set(pattern.members.map((each) => each.taskId.value)),
    ]
      .map(TaskId.of)
      .reduce((left, taskId) => left.forgot(taskId, NOW), pattern);

    expect(forgot.isWithdrawn).toBe(true);
    expect(forgot.pullEvents()).toMatchObject([
      { kind: 'pattern.settled', state: 'withdrawn' },
    ]);
  });

  it('lets go of a correction found caused outside the station, and withdraws once none remains (R11-P3-13)', () => {
    const only = member('task_1');
    const kept = member('task_2');
    const pattern = started(only).joined(kept, true);

    expect(
      pattern
        .without(only.correctionId, NOW)
        .members.map((each) => each.correctionId),
    ).toEqual([kept.correctionId]);
    expect(started(only).without(only.correctionId, NOW).isWithdrawn).toBe(
      true,
    );
    expect(pattern.without(CorrectionId.of('corr_elsewhere'), NOW)).toBe(
      pattern,
    );
  });

  it('keeps a correction caused outside the station as history once dismissed or resolved (R11-P3-13)', () => {
    const only = member('task_1');
    const dismissed = started(only)
      .joined(member('task_1'), true)
      .joined(member('task_2'), true)
      .dismissed(UserId.of('user_1'), NOW);
    const resolved = started(only)
      .joined(member('task_1'), true)
      .joined(member('task_2'), true)
      .filed(TASK_ROUTE, NOW)
      .merged(NOW)
      .quiet(at(RESOLVED_AFTER_MS / DAY_MS));

    expect(resolved.state).toBe('resolved');
    expect(dismissed.without(only.correctionId, NOW)).toBe(dismissed);
    expect(resolved.without(only.correctionId, NOW)).toBe(resolved);
  });

  it('changes no more once withdrawn', () => {
    const withdrawn = surfaced().withdrawn(NOW);

    expect(withdrawn.withdrawn(NOW)).toBe(withdrawn);
    expect(() => withdrawn.filed(TASK_ROUTE, NOW)).toThrow(InvalidPatternError);
  });

  it('drops the history check results of a forgotten task', () => {
    const filed = surfaced().filed(TASK_ROUTE, NOW);
    const [ofTask1, , ofTask2] = filed.members;
    const checked = filed.checked(
      HistoryCheck.of({
        command: 'npm run lint',
        at: NOW,
        results: [
          {
            correctionId: ofTask1.correctionId,
            outcome: 'caught',
            paths: [],
            pathsOmitted: 0,
          },
          {
            correctionId: ofTask2.correctionId,
            outcome: 'missed',
            paths: [],
            pathsOmitted: 0,
          },
        ],
      }),
    );

    expect(
      checked.forgot(TaskId.of('task_1'), NOW).historyCheck?.results,
    ).toEqual([
      {
        correctionId: ofTask2.correctionId,
        outcome: 'missed',
        paths: [],
        pathsOmitted: 0,
      },
    ]);
  });
});

const STATION = StationId.of('station_build');

const findingOf = (change: Partial<UsageFindingParts> = {}): UsageFinding =>
  UsageFinding.of({
    detector: 'cost-outlier',
    stationId: STATION,
    subject: null,
    proposal: null,
    summary:
      'Implementation costs $0.84 per successful run, 2.6× its baseline of $0.32',
    measure: {
      value: 0.84,
      threshold: 0.64,
      unit: 'USD per successful run',
      currency: 'USD',
    },
    runs: 10,
    tasks: 4,
    from: at(-3),
    to: at(-1),
    agentFingerprint: 'config_found',
    facts: [{ label: 'Cost per successful run', value: '$0.84' }],
    examples: [
      {
        runId: RunId.of('run_1'),
        taskId: TaskId.of('task_1'),
        beganAt: at(-1),
        note: '$2.10, accepted',
        output: null,
        steps: [],
      },
      {
        runId: RunId.of('run_2'),
        taskId: TaskId.of('task_2'),
        beganAt: at(-1),
        note: '$1.90, accepted',
        output: null,
        steps: [],
      },
    ],
    namedTasks: [],
    ...change,
  });

const found = (finding = findingOf(), surfaces = true, now = NOW) =>
  Pattern.ofFinding({
    id: PatternId.of('pattern_usage'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    finding,
    now,
    surfaces,
  });

const searched = () => found().filed({ kind: 'search' }, NOW);

const CONFIG_CHANGE = PullRequestUrl.of(
  'https://github.com/acme/config/pull/7',
);

// The config change its search proposed merged at NOW.
const searchMerged = () =>
  searched().configChangeMerged({
    pullRequest: CONFIG_CHANGE,
    files: null,
    mergedAt: NOW,
    basedOn: null,
    fingerprint: null,
    takenAt: null,
  });

const findingIn = (pattern: Pattern): UsageFinding | null =>
  pattern.evidence.source === 'usage' ? pattern.evidence.finding : null;

const settlingIn = (pattern: Pattern) =>
  pattern.evidence.source === 'usage' ? pattern.evidence.settling : null;

const waitingOf = (pattern: Pattern) => {
  const { stage } = pattern;

  if (stage.kind !== 'surfaced') {
    throw new Error('a surfaced pattern waits for the team');
  }

  return stage;
};

const fixingOf = (pattern: Pattern) => {
  const { stage } = pattern;

  if (stage.kind !== 'fixing') {
    throw new Error('a filed pattern is being fixed');
  }

  return stage;
};

const fixedOf = (pattern: Pattern) => {
  const stage = fixingOf(pattern);
  const { fixingSince } = stage;

  if (fixingSince === null) {
    throw new Error('a fixed pattern is fixing since a time');
  }

  return { ...stage, fixingSince };
};

const fieldsOf = (pattern: Pattern) => ({
  id: pattern.id,
  workspaceId: pattern.workspaceId,
  teamId: pattern.teamId,
  lineId: pattern.lineId,
  key: pattern.key,
  summary: pattern.summary,
  type: pattern.type,
  evidence: pattern.evidence,
  stage: pattern.stage,
  searchFix: pattern.searchFix,
  canaryVerdict: pattern.canaryVerdict,
  searchBlock: pattern.searchBlock,
  searchPullRequest: pattern.searchPullRequest,
  history: pattern.history,
  version: pattern.version,
});

describe('a pattern that takes in another naming the same mistake', () => {
  const other = (first = member('task_3'), id = 'pattern_2') =>
    Pattern.ofCorrection({
      id: PatternId.of(id),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key: 'cli-error-messages-inconsistent',
      summary: 'The CLI says only "not found"',
      type: 'codebase',
      member: first,
      surfaces: true,
    });

  it('counts the corrections of both, once each, and surfaces when that makes it ready', () => {
    const shared = member('task_1');
    const kept = started(shared);
    const absorbed = other(shared).joined(member('task_2'), true);

    const merged = kept.absorbed(
      absorbed.joined(member('task_2'), true),
      NOW,
      true,
    );

    expect(merged.tally).toEqual({ seen: 3, tasks: 2 });
    expect(merged.state).toBe('surfaced');
    expect(merged.key).toBe('missing-null-check');
    expect(kinds(merged)).toEqual(['pattern.surfaced']);
  });

  it('keeps the summary it took in and why, so the team sees what was merged', () => {
    const merged = started().absorbed(
      other(),
      NOW,
      true,
      'Both leave the missing resource unnamed',
    );
    const unsaid = started().absorbed(other(), NOW, true);

    expect(merged.merges).toEqual([
      {
        summary: 'The CLI says only "not found"',
        reason: 'Both leave the missing resource unnamed',
        at: NOW,
      },
    ]);
    expect(unsaid.merges.map((each) => each.reason)).toEqual([
      'The same mistake',
    ]);
  });

  it('keeps watching when the corrections of both are still too few', () => {
    const merged = started().absorbed(other(), NOW, true);

    expect(merged.tally).toEqual({ seen: 2, tasks: 2 });
    expect(merged.state).toBe('watching');
  });

  it('stays fixing for corrections made before its fix, and reopens for one made after', () => {
    const fixing = surfaced().filed(TASK_ROUTE, NOW).merged(NOW);
    fixing.pullEvents();

    const before = fixing.absorbed(other(member('task_3', at(-1))), NOW, true);
    expect(before.state).toBe('fixing');
    expect(before.tally.seen).toBe(4);

    const after = fixing.absorbed(other(member('task_3', at(1))), at(2), true);
    expect(after.state).toBe('surfaced');
    expect(kinds(after)).toEqual(['pattern.surfaced', 'pattern.reopened']);
  });

  it('takes in only a pattern still watching, or one waiting for the team without a search', () => {
    expect(other().absorbable).toBe(true);
    expect(surfaced().absorbable).toBe(true);
    expect(surfacedStation().claimedForSearch(NOW).absorbable).toBe(false);
    expect(surfaced().filed(TASK_ROUTE, NOW).absorbable).toBe(false);
    expect(() =>
      other().absorbed(surfaced().filed(TASK_ROUTE, NOW), NOW, true),
    ).toThrow(InvalidPatternError);
  });

  it('does not take in itself', () => {
    const pattern = started();

    expect(() => pattern.absorbed(pattern, NOW, true)).toThrow(
      InvalidPatternError,
    );
  });
});

describe('a pattern from usage', () => {
  it('has one detector, one station and a finding, and no corrections', () => {
    const pattern = found();

    expect(pattern.source).toBe('usage');
    expect(pattern.evidence).toMatchObject({
      source: 'usage',
      detector: 'cost-outlier',
      stationId: STATION,
    });
    expect(pattern.key).toBe('usage:cost-outlier:station_build');
    expect(pattern.stations).toEqual([STATION]);
    expect(pattern.type).toBe('station');
    expect(pattern.members).toEqual([]);
    expect(pattern.tally).toEqual({ seen: 10, tasks: 4 });
    expect(pattern.rank(NOW)).toBeCloseTo(0.84 / 0.64);
    expect(() => pattern.joined(member('task_1'), true)).toThrow(
      InvalidPatternError,
    );
  });

  it('is never brought forward by a person while it is watched, since only the runs surface it', () => {
    const watched = found(findingOf(), false);

    expect(watched.state).toBe('watching');
    expect(watched.filingBlock(NOW)).toBe('not-waiting');
    expect(() => watched.filed(TASK_ROUTE, NOW)).toThrow(InvalidPatternError);
  });

  it('surfaces with what the detector found, on a line that surfaces patterns', () => {
    const pattern = found();

    expect(pattern.state).toBe('surfaced');
    expect(pattern.pullEvents()).toMatchObject([
      {
        kind: 'pattern.surfaced',
        summary:
          'Implementation costs $0.84 per successful run, 2.6× its baseline of $0.32',
        evidence: {
          source: 'usage',
          detector: 'cost-outlier',
          runs: 10,
          tasks: 4,
        },
      },
    ]);
    expect(found(findingOf(), false).state).toBe('watching');
  });

  it('surfaces with the headline of its prose, and with none when it has no prose', () => {
    const prose: FindingProse = {
      headline: 'Implementation costs 2.6× its baseline',
      paragraphs: [[text('Each accepted run costs '), value('$0.84')]],
      share: null,
      proposal: null,
      examplesLead: null,
    };

    expect(found(findingOf({ prose })).pullEvents()).toMatchObject([
      {
        kind: 'pattern.surfaced',
        evidence: {
          source: 'usage',
          headline: 'Implementation costs 2.6× its baseline',
        },
      },
    ]);
    expect(found().pullEvents()).toMatchObject([
      {
        kind: 'pattern.surfaced',
        evidence: { source: 'usage', headline: null },
      },
    ]);
  });

  it('is found only past its threshold and its evidence minimum', () => {
    expect(() =>
      findingOf({
        measure: {
          value: 0.6,
          threshold: 0.64,
          unit: 'USD per successful run',
          currency: 'USD',
        },
      }),
    ).toThrow(InvalidPatternError);
    expect(() => found(findingOf({ runs: 5, tasks: 2 }))).not.toThrow();
    expect(() => found(findingOf({ runs: 4, tasks: 2 }))).toThrow(
      InvalidPatternError,
    );
    expect(() => found(findingOf({ tasks: 1 }))).toThrow(InvalidPatternError);
    expect(() =>
      found().measured(findingOf({ tasks: 1 }), at(1), true),
    ).toThrow(InvalidPatternError);
  });

  it('rehydrates a stored finding by its structure, not by the evidence minimum of today', () => {
    const pattern = found();
    const { evidence } = pattern;

    if (evidence.source !== 'usage') {
      throw new Error('a pattern from usage has usage evidence');
    }

    expect(
      Pattern.rehydrate({
        ...fieldsOf(pattern),
        evidence: { ...evidence, finding: findingOf({ runs: 3, tasks: 1 }) },
      }).tally,
    ).toEqual({ seen: 3, tasks: 1 });
    expect(() => findingOf({ tasks: 0 })).toThrow(InvalidPatternError);
    expect(() => findingOf({ runs: 2, tasks: 3 })).toThrow(InvalidPatternError);
  });

  it('is measured only by the detector and station that found it', () => {
    expect(() =>
      found().measured(
        findingOf({ stationId: StationId.of('station_other') }),
        NOW,
        true,
      ),
    ).toThrow(InvalidPatternError);
  });

  it('keeps the latest finding while it waits for the team', () => {
    const newer = findingOf({
      summary:
        'Implementation costs $0.90 per successful run, 2.8× its baseline of $0.32',
      measure: {
        value: 0.9,
        threshold: 0.64,
        unit: 'USD per successful run',
        currency: 'USD',
      },
    });
    const measured = found().measured(newer, at(1), true);

    expect(measured.state).toBe('surfaced');
    expect(measured.summary).toBe(newer.summary);
    expect(findingIn(measured)?.equals(newer)).toBe(true);
  });

  it('is withdrawn while watching 30 days after the last run its finding saw', () => {
    const watching = found(findingOf(), false);
    const days = WITHDRAWN_UNSEEN_MS / DAY_MS;
    const remeasured = watching.measured(
      findingOf({ facts: [{ label: 'Model', value: 'claude-opus-4-5' }] }),
      at(days - 2),
      false,
    );

    expect(watching.measured(null, at(days - 2), false)).toBe(watching);
    expect(watching.measured(null, at(days - 1), false).isWithdrawn).toBe(true);
    expect(remeasured.measured(null, at(days - 1), false).isWithdrawn).toBe(
      true,
    );
    expect(found().measured(null, at(days * 2), true).state).toBe('surfaced');
  });

  it('settles by its measure on the runs after its fix, not by quiet days', () => {
    const fixing = searched();

    expect(fixing.state).toBe('fixing');
    expect(fixing.quiet(at(RESOLVED_AFTER_MS / DAY_MS + 1))).toBe(fixing);
    expect(fixing.measured(findingOf(), at(1), true)).toBe(fixing);
    expect(searchMerged().settledBy({ kind: 'under' }, at(1)).state).toBe(
      'resolved',
    );
  });

  it('keeps how far its fix settled while fixing, and nothing once it is not', () => {
    const fixing = searched();
    const counting = fixing.settledBy(
      {
        kind: 'waiting',
        progress: { runs: 3, tasks: null, waitingFor: 'runs-on-new-config' },
      },
      at(1),
    );

    expect(settlingIn(found())).toBeNull();
    expect(settlingIn(fixing)).toEqual({
      runs: 0,
      tasks: null,
      waitingFor: 'runs-on-new-config',
    });
    expect(
      fixing.settledBy(
        {
          kind: 'waiting',
          progress: { runs: 0, tasks: null, waitingFor: 'runs-on-new-config' },
        },
        at(1),
      ),
    ).toBe(fixing);
    expect(settlingIn(counting)).toEqual({
      runs: 3,
      tasks: null,
      waitingFor: 'runs-on-new-config',
    });
    expect(
      settlingIn(searchMerged().settledBy({ kind: 'under' }, at(2))),
    ).toBeNull();
    expect(
      settlingIn(
        found(findingOf({ agentFingerprint: null })).filed(
          { kind: 'search' },
          NOW,
        ),
      ),
    ).toEqual({ runs: 0, tasks: null, waitingFor: 'time' });
  });

  it('is withdrawn when the runs after its fix are priced in another currency', () => {
    expect(
      searched().settledBy({ kind: 'incomparable' }, at(1)).isWithdrawn,
    ).toBe(true);
  });

  it('limits facts and examples when a finding is made, not when one is loaded', () => {
    const facts = Array.from({ length: 13 }, (_, index) => ({
      label: `Fact ${index}`,
      value: 'a value',
    }));
    const examples = Array.from({ length: 4 }, (_, index) => ({
      runId: RunId.of(`run_${index}`),
      taskId: TaskId.of(`task_${index}`),
      beganAt: at(-1),
      note: '$2.10, accepted',
      output: null,
      steps: [],
    }));
    const parts = (change: Partial<UsageFindingParts>) => ({
      ...findingOf(),
      ...change,
    });

    expect(() => UsageFinding.of(parts({ facts, examples }))).not.toThrow();
    expect(() => UsageFinding.found(parts({ facts }))).toThrow(
      InvalidPatternError,
    );
    expect(() => UsageFinding.found(parts({ examples }))).toThrow(
      InvalidPatternError,
    );
    expect(() =>
      UsageFinding.found(parts({ facts: facts.slice(0, 12) })),
    ).not.toThrow();
  });

  it('names at most 10 failed tests of an example run, each once and by a name', () => {
    const withTests = (failedTests: readonly string[]) => ({
      ...findingOf(),
      examples: [
        {
          runId: RunId.of('run_check'),
          taskId: TaskId.of('task_check'),
          beganAt: at(-1),
          note: 'Failed after hand-over',
          output: 'TestTimeoutError: Test timed out in 5000ms.',
          steps: [],
          failedTests,
        },
      ],
    });
    const tests = Array.from(
      { length: 11 },
      (_, index) => `test/db.test.ts > migrates ${index}`,
    );

    expect(
      UsageFinding.found(withTests(tests.slice(0, 10))).examples[0]
        ?.failedTests,
    ).toEqual(tests.slice(0, 10));
    expect(() => UsageFinding.found(withTests(tests))).toThrow(
      InvalidPatternError,
    );
    expect(() => UsageFinding.found(withTests(['a > b', 'a > b']))).toThrow(
      InvalidPatternError,
    );
    expect(() => UsageFinding.found(withTests([' ']))).toThrow(
      InvalidPatternError,
    );
  });

  it('keys an unused skill by its station and skill, and holds it to 30 runs on 2 tasks', () => {
    const skill = (runs: number, tasks: number) =>
      findingOf({
        detector: 'unused-skill',
        subject: 'our-migrations',
        summary:
          'Implementation had the skill our-migrations on 30 runs in a row, and none of them read it',
        measure: {
          value: 30,
          threshold: 30,
          unit: 'runs with the skill and no read of it',
          currency: null,
        },
        runs,
        tasks,
      });

    expect(found(skill(30, 2))).toMatchObject({
      key: 'usage:unused-skill:station_build:our-migrations',
      type: 'station',
      state: 'surfaced',
    });
    expect(() => found(skill(30, 1))).toThrow(InvalidPatternError);
    expect(() => found(skill(29, 2))).toThrow(InvalidPatternError);
  });

  it('is withdrawn when what it is about is removed from its station, unless it is fixed or a station search for it is being asked for', () => {
    const withdrawnFrom = (pattern: Pattern, now = NOW) =>
      pattern.removedFromStation(now).isWithdrawn;
    const claimed = found().claimedForSearch(NOW);

    expect(withdrawnFrom(found())).toBe(true);
    expect(withdrawnFrom(found(findingOf(), false))).toBe(true);
    expect(withdrawnFrom(claimed)).toBe(false);
    expect(
      withdrawnFrom(claimed, new Date(NOW.getTime() + SEARCH_CLAIM_MS)),
    ).toBe(true);
    expect(withdrawnFrom(searched())).toBe(false);
    expect(
      withdrawnFrom(searchMerged().settledBy({ kind: 'under' }, at(1))),
    ).toBe(false);
  });

  it('drops how far its fix settled when its station search ends without a config change', () => {
    const ended = searched().searchEnded(
      'The replay of the live config failed.',
      at(1),
    );

    expect(ended.state).toBe('surfaced');
    expect(settlingIn(ended)).toBeNull();
  });

  it('opens again only on a finding after its fix that meets the evidence minimum', () => {
    const fixing = searched();
    const thin = findingOf({ from: at(1), to: at(2), runs: 4, tasks: 2 });
    const oneTask = findingOf({ from: at(1), to: at(2), runs: 10, tasks: 1 });

    expect(() =>
      fixing.settledBy({ kind: 'over', finding: thin }, at(2)),
    ).toThrow(InvalidPatternError);
    expect(() =>
      fixing.settledBy({ kind: 'over', finding: oneTask }, at(2)),
    ).toThrow(InvalidPatternError);
  });

  it('opens again when the runs after its fix are still over the threshold, once its change has a verdict (DOP-25)', () => {
    const awaiting = searchMerged();
    const after = findingOf({
      from: at(1),
      to: at(2),
      agentFingerprint: 'config_new',
    });

    expect(awaiting.settledBy({ kind: 'over', finding: after }, at(2))).toBe(
      awaiting,
    );

    const fixing = awaiting.changeJudged({
      kind: 'inconclusive',
      confidence: 'low',
      before: { count: 3, runs: 40 },
      after: { count: 1, runs: 40 },
      pValue: 0.3,
      at: at(2),
    });
    fixing.pullEvents();

    expect(fixing.state).toBe('fixing');

    const reopened = fixing.settledBy({ kind: 'over', finding: after }, at(2));

    expect(reopened.state).toBe('surfaced');
    expect(reopened.route).toBeNull();
    expect(reopened.pullEvents().map((event) => event.kind)).toEqual([
      'pattern.surfaced',
      'pattern.reopened',
    ]);
    expect(() =>
      fixing.settledBy({ kind: 'over', finding: findingOf() }, at(2)),
    ).toThrow(InvalidPatternError);
    expect(() => found().settledBy({ kind: 'under' }, NOW)).toThrow(
      InvalidPatternError,
    );
  });

  it('never opens again on runs of the config it was found on once its search’s config change merged, however long after the merge (R11-P3-50)', () => {
    expect(searched().fixedByConfigChange).toBe(false);
    expect(searchMerged().fixedByConfigChange).toBe(true);

    const watching = searchMerged().changeJudged({
      kind: 'inconclusive',
      confidence: 'low',
      before: null,
      after: null,
      pValue: null,
      at: at(1),
      counts: 'station-outcome',
    });
    const onOldConfig = findingOf({
      from: at(30),
      to: at(31),
      agentFingerprint: 'config_found',
    });
    const onNewConfig = findingOf({
      from: at(30),
      to: at(31),
      agentFingerprint: 'config_new',
    });

    expect(() =>
      watching.settledBy({ kind: 'over', finding: onOldConfig }, at(32)),
    ).toThrow(InvalidPatternError);
    expect(
      watching.settledBy({ kind: 'over', finding: onNewConfig }, at(32)).state,
    ).toBe('surfaced');
    expect(() =>
      watching.settledBy(
        { kind: 'over', finding: onOldConfig },
        at(32),
        at(31),
      ),
    ).toThrow(InvalidPatternError);
    // Runs on the config it was found on after the change took effect: the change was rolled back.
    expect(
      watching.settledBy({ kind: 'over', finding: onOldConfig }, at(32), at(29))
        .state,
    ).toBe('surfaced');
  });

  it('waits for its change’s verdict once resolved too, then opens again on a finding after its fix (DOP-25)', () => {
    const held = searchMerged().settledBy({ kind: 'under' }, at(1));
    const after = findingOf({
      from: at(1),
      to: at(2),
      agentFingerprint: 'config_new',
    });

    expect(held.measured(after, at(2), true)).toBe(held);
    expect(
      held
        .changeJudged({
          kind: 'inconclusive',
          confidence: 'low',
          before: { count: 3, runs: 40 },
          after: { count: 2, runs: 40 },
          pValue: 0.3,
          at: at(2),
        })
        .measured(after, at(3), true).state,
    ).toBe('surfaced');
  });

  it('opens again on settling over its threshold at once when its verdict cannot count it', () => {
    const unread = (pattern: Pattern) =>
      Pattern.rehydrate({
        ...fieldsOf(pattern),
        evidence: {
          source: 'usage',
          detector: 'cost-outlier',
          stationId: STATION,
          finding: findingOf({
            measure: {
              value: 0.84,
              threshold: 0.64,
              unit: 'USD per successful run',
              currency: null,
            },
          }),
          settling: settlingIn(pattern),
        },
      });

    expect(
      unread(searchMerged()).settledBy(
        {
          kind: 'over',
          finding: findingOf({
            from: at(1),
            to: at(2),
            agentFingerprint: 'config_new',
          }),
        },
        at(2),
      ).state,
    ).toBe('surfaced');
  });

  it('opens again once resolved only for a finding on runs after its fix', () => {
    const resolved = searchMerged()
      .changeJudged({
        kind: 'inconclusive',
        confidence: 'low',
        before: { count: 3, runs: 40 },
        after: { count: 2, runs: 40 },
        pValue: 0.3,
        at: at(1),
      })
      .settledBy({ kind: 'under' }, at(1));

    expect(resolved.measured(findingOf(), at(2), true)).toBe(resolved);
    expect(
      resolved.measured(findingOf({ from: at(1), to: at(2) }), at(2), true)
        .state,
    ).toBe('surfaced');
  });

  it('never opens again once resolved on runs from between the merge of its search’s change and the station taking it', () => {
    const resolved = searched()
      .configChangeMerged({
        pullRequest: CONFIG_CHANGE,
        files: null,
        mergedAt: NOW,
        basedOn: 'config_found',
        fingerprint: 'config_new',
        takenAt: at(3),
      })
      .changeJudged({
        kind: 'helped',
        confidence: 'medium',
        before: { count: 30, runs: 40 },
        after: { count: 2, runs: 40 },
        pValue: null,
        at: at(5),
      })
      .settledBy({ kind: 'under' }, at(5));
    const beforeLive = findingOf({ from: at(2), to: at(5) });
    const sinceLive = findingOf({ from: at(4), to: at(5) });

    expect(resolved.measured(beforeLive, at(6), true)).toBe(resolved);
    expect(resolved.measured(sinceLive, at(6), true).state).toBe('surfaced');
  });

  it('comes back from a dismissal at twice its threshold on runs after it, or once the dismissal ends', () => {
    const dismissed = found().dismissed(UserId.of('user_1'), NOW);
    const higher = (value: number, from = at(1)) =>
      findingOf({
        measure: {
          value,
          threshold: 0.64,
          unit: 'USD per successful run',
          currency: 'USD',
        },
        from,
        to: at(2),
      });

    expect(dismissed.measured(higher(1.27), at(2), true).state).toBe(
      'dismissed',
    );
    expect(dismissed.measured(higher(1.28), at(2), true).state).toBe(
      'surfaced',
    );
    expect(dismissed.measured(higher(2, at(-3)), at(2), true).state).toBe(
      'dismissed',
    );
    expect(
      dismissed.measured(findingOf(), at(DISMISSED_FOR_MS / DAY_MS), true)
        .state,
    ).toBe('surfaced');
    expect(dismissed.measured(higher(2), at(2), false).state).toBe('dismissed');
  });

  it('holds a maintenance slot the same way a pattern from corrections does', () => {
    const fromUsage = found();
    const fromCorrections = surfaced();

    for (const pattern of [fromUsage, fromCorrections]) {
      const filed = pattern.filed(TASK_ROUTE, NOW);

      expect(pattern.holdsSlot).toBe(false);
      expect(filed.holdsSlot).toBe(true);
      expect(filed.merged(NOW).holdsSlot).toBe(false);
      expect(pattern.filed({ kind: 'search' }, NOW).holdsSlot).toBe(false);
    }
  });

  it('forgets the example runs of a deleted task and keeps its counts', () => {
    const forgot = found().forgot(TaskId.of('task_1'), NOW);

    expect(forgot.isWithdrawn).toBe(false);
    expect(
      findingIn(forgot)?.examples.map((each) => each.taskId.value),
    ).toEqual(['task_2']);
    expect(forgot.tally).toEqual({ seen: 10, tasks: 4 });
    expect(forgot.forgot(TaskId.of('task_9'), NOW)).toBe(forgot);
  });

  it('is never checked against a corrected history', () => {
    const filed = found().filed(TASK_ROUTE, NOW);

    expect(() =>
      filed.checked(
        HistoryCheck.of({
          command: 'npm run lint',
          at: NOW,
          results: [
            {
              correctionId: CorrectionId.of('corr_1'),
              outcome: 'caught',
              paths: [],
              pathsOmitted: 0,
            },
          ],
        }),
      ),
    ).toThrow(InvalidPatternError);
  });

  it('takes no replay’s check either', () => {
    expect(() =>
      found().assertReplayCheck(
        HistoryCheck.of({
          command: 'npm run lint',
          at: NOW,
          results: [
            {
              correctionId: CorrectionId.of('corr_1'),
              outcome: 'caught',
              paths: [],
              pathsOmitted: 0,
            },
          ],
        }),
        NOW,
      ),
    ).toThrow(InvalidPatternError);
  });

  it('is not rehydrated from a row whose evidence contradicts itself', () => {
    const pattern = found();
    const fields = fieldsOf(pattern);
    const usage = pattern.evidence;

    expect(Pattern.rehydrate(fields).key).toBe(pattern.key);

    if (usage.source !== 'usage') {
      throw new Error('the pattern does not come from usage');
    }

    expect(() =>
      Pattern.rehydrate({
        ...fields,
        evidence: { ...usage, stationId: StationId.of('station_other') },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({ ...fields, key: 'usage:cost-outlier:other' }),
    ).toThrow(InconsistentStateError);
    expect(() => Pattern.rehydrate({ ...fields, type: 'codebase' })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      Pattern.rehydrate({
        ...fields,
        evidence: {
          ...usage,
          settling: { runs: 0, tasks: null, waitingFor: 'runs' },
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(searched()),
        evidence: { ...usage, settling: null },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(surfaced()),
        evidence: { source: 'corrections', members: [], historyCheck: null },
      }),
    ).toThrow(InconsistentStateError);
  });
});

const REVIEW = StationId.of('station_review');

const bounceOf = (change: Partial<UsageFindingParts> = {}): UsageFinding =>
  UsageFinding.of({
    detector: 'hand-off-bounce',
    stationId: STATION,
    subject: REVIEW.value,
    summary:
      'Review sent work from Implementation back on 3 tasks in the last 14 days',
    proposal:
      'Agree on what work from Implementation must have before Review takes it',
    measure: {
      value: 3,
      threshold: 3,
      unit: 'tasks sent back',
      currency: null,
    },
    runs: 4,
    tasks: 3,
    from: at(-5),
    to: at(-1),
    agentFingerprint: null,
    facts: [{ label: 'Passed on by', value: 'Implementation' }],
    examples: [
      {
        runId: RunId.of('run_9'),
        taskId: TaskId.of('task_9'),
        beganAt: at(-1),
        note: '“The tests do not pass.”',
        output: null,
        steps: [],
      },
    ],
    namedTasks: [],
    ...change,
  });

const slowSetupOf = (): UsageFinding =>
  UsageFinding.of({
    detector: 'slow-setup',
    stationId: STATION,
    subject: null,
    summary:
      'Implementation runs spend 75% of their time in setup, 2m 30s per run over the last 12 runs',
    proposal:
      'Make setup faster with a warm image, a cached install or a smaller checkout',
    measure: {
      value: 75,
      threshold: 50,
      unit: '% of wall time in setup',
      currency: null,
    },
    runs: 12,
    tasks: 3,
    from: at(-5),
    to: at(-1),
    agentFingerprint: null,
    facts: [{ label: 'Slowest setup steps', value: 'setup 2m, restore 30s' }],
    examples: [
      {
        runId: RunId.of('run_9'),
        taskId: TaskId.of('task_9'),
        beganAt: at(-1),
        note: 'Setup took 2m 30s of 3m 20s, 75%',
        output: null,
        steps: [],
      },
    ],
    namedTasks: [],
  });

describe('a slow-setup pattern', () => {
  it('is about the code and goes to a task, not to the team', () => {
    const pattern = found(slowSetupOf());

    expect(pattern.type).toBe('codebase');
    expect(pattern.filesTo).toBe('task');
    expect(pattern.filesAutomatically).toBe(true);
  });

  it('goes to a station search once the agent of its task finds the slow setup in the station config', () => {
    const note =
      'Station config: cache the npm install in the setup of acme/api.';
    const pattern = found(slowSetupOf())
      .filed(TASK_ROUTE, NOW)
      .handedBack(TaskId.of('task_fix'), note, at(1));

    expect(pattern).toMatchObject({ type: 'station', state: 'surfaced' });
    expect(pattern.filesTo).toBe('search');
  });
});

const teamPattern = () => found(bounceOf());

describe('a hand-off bounce pattern', () => {
  it('is about how the team works, keyed by the two stations, and goes to the team', () => {
    const pattern = found(bounceOf());

    expect(pattern.key).toBe(
      'usage:hand-off-bounce:station_build:station_review',
    );
    expect(pattern.type).toBe('process');
    expect(pattern.filesTo).toBe('team');
    expect(found().filesTo).toBe('search');
    expect(surfaced().filesTo).toBe('task');
  });

  it('tells the team what to agree on when it surfaces', () => {
    expect(found(bounceOf()).pullEvents()).toMatchObject([
      {
        kind: 'pattern.surfaced',
        type: 'process',
        toTeam: true,
        at: NOW,
        evidence: {
          source: 'usage',
          detector: 'hand-off-bounce',
          runs: 4,
          tasks: 3,
          proposal:
            'Agree on what work from Implementation must have before Review takes it',
        },
      },
    ]);
  });

  it('names the station it hands off to as its subject, and a cost outlier names none', () => {
    expect(() => bounceOf({ subject: null })).toThrow(InvalidPatternError);
    expect(() => bounceOf({ subject: STATION.value })).toThrow(
      InvalidPatternError,
    );
    expect(() => findingOf({ subject: REVIEW.value })).toThrow(
      InvalidPatternError,
    );
  });

  it('is found only on 3 tasks', () => {
    expect(() =>
      found(
        bounceOf({
          tasks: 2,
          runs: 4,
          measure: {
            value: 3,
            threshold: 3,
            unit: 'tasks sent back',
            currency: null,
          },
        }),
      ),
    ).toThrow(InvalidPatternError);
  });

  it('goes to fixing by the team as soon as it surfaces, files nothing and holds no slot', () => {
    const pattern = teamPattern();

    expect(pattern.state).toBe('fixing');
    expect(pattern.route).toEqual({ kind: 'team' });
    expect(pattern.fixingSince).toEqual(NOW);
    expect(pattern.holdsSlot).toBe(false);
    expect(pattern.fixedIn).toBeNull();
    expect(pattern.history).toMatchObject({ filed: 0 });
    expect(settlingIn(pattern)).toEqual({
      runs: 0,
      tasks: 0,
      waitingFor: 'window-end',
    });
    expect(kinds(teamPattern())).toEqual(['pattern.surfaced']);
  });

  it('is never filed, to the team or anywhere else', () => {
    const pattern = teamPattern();

    expect(() => pattern.filed({ kind: 'team' }, NOW)).toThrow(
      InvalidPatternError,
    );
    expect(() =>
      pattern.filed({ kind: 'memory', proposalId: 'm' }, NOW),
    ).toThrow(InvalidPatternError);
    expect(() => pattern.ensureFileable(NOW)).toThrow(InvalidPatternError);
    expect(() => found(bounceOf(), false).filed({ kind: 'team' }, NOW)).toThrow(
      InvalidPatternError,
    );
  });

  it('can be dismissed while the team works on it, and settles as dismissed', () => {
    const pattern = teamPattern();
    pattern.pullEvents();
    const dismissed = pattern.dismissed(UserId.of('user_1'), at(1));

    expect(dismissed.state).toBe('dismissed');
    expect(dismissed.route).toBeNull();
    expect(dismissed.pullEvents()).toMatchObject([
      { kind: 'pattern.settled', state: 'dismissed' },
    ]);
  });

  it('is not dismissed while a task fixes it', () => {
    const fixing = found().filed(TASK_ROUTE, NOW).merged(NOW);

    expect(fixing.state).toBe('fixing');
    expect(() => fixing.dismissed(UserId.of('user_1'), at(1))).toThrow(
      InvalidPatternError,
    );
  });

  it('is fixing again when it comes back after a dismissal', () => {
    const dismissed = teamPattern().dismissed(UserId.of('user_1'), NOW);
    dismissed.pullEvents();
    const back = dismissed.measured(
      bounceOf({ from: at(1), to: at(DISMISSED_FOR_MS / DAY_MS) }),
      at(DISMISSED_FOR_MS / DAY_MS),
      true,
    );

    expect(back.state).toBe('fixing');
    expect(back.route).toEqual({ kind: 'team' });
    expect(back.fixingSince).toEqual(at(DISMISSED_FOR_MS / DAY_MS));
    expect(kinds(back)).toEqual(['pattern.surfaced']);
  });

  it('settles as resolved when its bounces stop, so its notice closes', () => {
    const pattern = teamPattern();
    pattern.pullEvents();
    const resolved = pattern.settledBy({ kind: 'under' }, at(14));

    expect(resolved.state).toBe('resolved');
    expect(resolved.pullEvents()).toMatchObject([
      { kind: 'pattern.settled', state: 'resolved', at: at(14) },
    ]);
  });

  it('goes to the team only as a usage pattern about how the team works', () => {
    expect(() => found().filed({ kind: 'team' }, NOW)).toThrow(
      InvalidPatternError,
    );
    expect(() =>
      started(member('task_1'), true, 'station')
        .joined(member('task_1'), true)
        .joined(member('task_2'), true)
        .filed({ kind: 'team' }, NOW),
    ).toThrow(InvalidPatternError);
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(searched()),
        stage: {
          ...fixedOf(searchMerged()),
          route: { kind: 'team' },
          configFix: null,
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(Pattern.rehydrate(fieldsOf(teamPattern())).route).toEqual({
      kind: 'team',
    });
    const usageIn = (pattern: Pattern) => {
      if (pattern.evidence.source !== 'usage') {
        throw new Error('not a usage pattern');
      }
      return pattern.evidence;
    };
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(teamPattern()),
        evidence: {
          ...usageIn(teamPattern()),
          settling: { runs: 0, tasks: null, waitingFor: 'runs' },
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(searched()),
        evidence: {
          ...usageIn(searched()),
          settling: { runs: 0, tasks: 0, waitingFor: 'window-end' },
        },
      }),
    ).toThrow(InconsistentStateError);
  });

  it('settles by the bounces after it surfaced', () => {
    const waiting = teamPattern().settledBy(
      {
        kind: 'waiting',
        progress: { runs: 1, tasks: 1, waitingFor: 'window-end' },
      },
      at(3),
    );

    expect(settlingIn(waiting)).toEqual({
      runs: 1,
      tasks: 1,
      waitingFor: 'window-end',
    });
    expect(
      waiting.settledBy(
        {
          kind: 'waiting',
          progress: { runs: 1, tasks: 1, waitingFor: 'window-end' },
        },
        at(4),
      ),
    ).toBe(waiting);
    expect(waiting.settledBy({ kind: 'under' }, at(14)).state).toBe('resolved');

    const reopened = waiting.settledBy(
      { kind: 'over', finding: bounceOf({ from: at(1), to: at(5) }) },
      at(5),
    );

    expect(reopened.state).toBe('fixing');
    expect(reopened.route).toEqual({ kind: 'team' });
    expect(reopened.fixingSince).toEqual(at(5));
    expect(kinds(reopened)).toContain('pattern.reopened');
    expect(() =>
      waiting.settledBy({ kind: 'over', finding: bounceOf() }, at(5)),
    ).toThrow(InvalidPatternError);
  });

  it('surfaces again and settles afresh, without settling first, when it opens again while it settles', () => {
    const pattern = teamPattern();
    pattern.pullEvents();

    const reopened = pattern.settledBy(
      { kind: 'over', finding: bounceOf({ from: at(1), to: at(5) }) },
      at(5),
    );

    expect(reopened.state).toBe('fixing');
    expect(reopened.fixingSince).toEqual(at(5));
    expect(reopened.surfacedAt).toEqual(at(5));
    expect(kinds(reopened)).toEqual(['pattern.surfaced', 'pattern.reopened']);
  });

  it('surfaces again and settles afresh when the bounces come back after it resolved', () => {
    const resolved = teamPattern().settledBy({ kind: 'under' }, at(14));
    resolved.pullEvents();

    const reopened = resolved.measured(
      bounceOf({ from: at(15), to: at(18) }),
      at(18),
      true,
    );

    expect(reopened.state).toBe('fixing');
    expect(reopened.route).toEqual({ kind: 'team' });
    expect(reopened.fixingSince).toEqual(at(18));
    expect(kinds(reopened)).toEqual(['pattern.surfaced', 'pattern.reopened']);
  });

  it('comes back once its dismissal runs out, though the bounces began before it', () => {
    const dismissed = teamPattern().dismissed(UserId.of('user_1'), at(1));
    dismissed.pullEvents();
    const until = at(1 + DISMISSED_FOR_MS / DAY_MS);

    expect(
      dismissed.measured(bounceOf({ from: at(-5), to: at(80) }), at(80), true)
        .state,
    ).toBe('dismissed');

    const back = dismissed.measured(
      bounceOf({ from: at(-5), to: until }),
      until,
      true,
    );

    expect(back.state).toBe('fixing');
    expect(back.fixingSince).toEqual(until);
    expect(kinds(back)).toEqual(['pattern.surfaced']);
  });

  const storedSurfaced = () => {
    const fields = fieldsOf(teamPattern());

    if (fields.evidence.source !== 'usage') {
      throw new Error('not a usage pattern');
    }

    return Pattern.rehydrate({
      ...fields,
      evidence: { ...fields.evidence, settling: null },
      stage: {
        kind: 'surfaced',
        surfacedAt: at(-2),
        searchClaimedAt: null,
        searchEnd: null,
        searchRefusal: null,
        searchFailedAt: null,
        configFix: null,
        fixRevert: null,
        handBack: null,
        cameBackAfter: null,
      },
    });
  };

  it('moves on to settle from when it surfaced, with no new notice, when a sweep finds it still waiting for the team', () => {
    for (const swept of [
      storedSurfaced().measured(null, NOW, true),
      storedSurfaced().measured(bounceOf(), NOW, true),
    ]) {
      expect(swept.state).toBe('fixing');
      expect(swept.route).toEqual({ kind: 'team' });
      expect(swept.fixingSince).toEqual(at(-2));
      expect(swept.surfacedAt).toEqual(at(-2));
      expect(settlingIn(swept)).toEqual({
        runs: 0,
        tasks: 0,
        waitingFor: 'window-end',
      });
      expect(kinds(swept)).toEqual([]);
    }
  });

  it('surfaces a reverted task fix as one that does not go to the team, so its notice is not shown again', () => {
    const reverted = found()
      .filed(TASK_ROUTE, NOW)
      .merged(NOW)
      .fixReverted(
        {
          by: PullRequestUrl.of('https://github.com/acme/api/pull/162'),
          reason: null,
        },
        at(1),
      );

    expect(
      reverted.pullEvents().filter((each) => each.kind === 'pattern.surfaced'),
    ).toMatchObject([
      { toTeam: false, at: NOW },
      { toTeam: false, at: at(1) },
    ]);
  });

  it('is never offered for filing, even while it still waits for the team', () => {
    expect(storedSurfaced().filingBlock(NOW)).toBe('not-waiting');
    expect(teamPattern().filingBlock(NOW)).toBe('not-waiting');
    expect(() => storedSurfaced().ensureFileable(NOW)).toThrow(
      InvalidPatternError,
    );
  });
});

const CHECK_SUBJECT = '["acme/api","npm test"]';

const checksFindingOf = (
  change: Partial<UsageFindingParts> = {},
): UsageFinding =>
  UsageFinding.of({
    detector: 'checks-after-hand-over',
    stationId: STATION,
    subject: CHECK_SUBJECT,
    summary:
      'Implementation hands over work that fails npm test in acme/api, on 3 tasks in 14 days',
    proposal: 'Make the agents pass npm test before they hand over their work',
    measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
    runs: 3,
    tasks: 3,
    from: at(-3),
    to: at(-1),
    agentFingerprint: null,
    facts: [{ label: 'Check', value: 'npm test' }],
    examples: [
      {
        runId: RunId.of('run_3'),
        taskId: TaskId.of('task_3'),
        beganAt: at(-1),
        note: 'Failed after hand-over',
        output: 'FAIL src/settings.spec.ts',
        steps: [],
      },
      {
        runId: RunId.of('run_2'),
        taskId: TaskId.of('task_2'),
        beganAt: at(-1),
        note: 'Failed after hand-over',
        output: null,
        steps: [],
      },
    ],
    namedTasks: [
      { taskId: TaskId.of('task_3'), name: 'Login redirect' },
      { taskId: TaskId.of('task_2'), name: 'Billing export' },
    ],
    ...change,
  });

const checksFound = (finding = checksFindingOf()) => found(finding);

const checksFixing = () => checksFound().filed(TASK_ROUTE, NOW).merged(NOW);

describe('a pattern from checks that fail after hand-over', () => {
  it('is a codebase pattern keyed by its station and check', () => {
    const pattern = checksFound();

    expect(pattern.key).toBe(
      `usage:checks-after-hand-over:station_build:${CHECK_SUBJECT}`,
    );
    expect(pattern.type).toBe('codebase');
    expect(findingIn(pattern)?.shownFacts).toEqual([
      { label: 'Check', value: 'npm test' },
      { label: 'Tasks', value: 'Login redirect, Billing export and 1 more' },
    ]);
  });

  it('starts settling on the time window after its fix, counting tasks', () => {
    expect(settlingIn(checksFixing())).toEqual({
      runs: 0,
      tasks: 0,
      waitingFor: 'window-end',
    });
  });

  it('keeps the runs and tasks it counted while it waits for the window to end', () => {
    const counted = checksFixing().settledBy(
      {
        kind: 'waiting',
        progress: { runs: 2, tasks: 1, waitingFor: 'window-end' },
      },
      at(2),
    );

    expect(settlingIn(counted)).toEqual({
      runs: 2,
      tasks: 1,
      waitingFor: 'window-end',
    });
    expect(() =>
      checksFixing().settledBy(
        {
          kind: 'waiting',
          progress: { runs: 2, tasks: null, waitingFor: 'runs' },
        },
        at(2),
      ),
    ).toThrow(InconsistentStateError);
  });

  it('rehydrates only settling its time window gives', () => {
    const pattern = checksFixing();
    const fields = fieldsOf(pattern);
    const usage = pattern.evidence;

    if (usage.source !== 'usage') {
      throw new Error('the pattern does not come from usage');
    }

    expect(Pattern.rehydrate(fields).evidence).toEqual(usage);

    for (const settling of [
      { runs: 0, tasks: null, waitingFor: 'window-end' },
      { runs: 0, tasks: 0, waitingFor: 'runs' },
      { runs: 1, tasks: 2, waitingFor: 'window-end' },
    ] as const) {
      expect(() =>
        Pattern.rehydrate({ ...fields, evidence: { ...usage, settling } }),
      ).toThrow(InconsistentStateError);
    }

    const costly = searched();
    const costUsage = costly.evidence;

    if (costUsage.source !== 'usage') {
      throw new Error('the pattern does not come from usage');
    }

    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(costly),
        evidence: {
          ...costUsage,
          settling: { runs: 0, tasks: 0, waitingFor: 'window-end' },
        },
      }),
    ).toThrow(InconsistentStateError);
  });

  it('refuses a finding with a blank subject, a blank quote or tasks it cannot name', () => {
    expect(() => checksFindingOf({ subject: ' ' })).toThrow(
      InvalidPatternError,
    );
    expect(() =>
      checksFindingOf({
        examples: [
          {
            runId: RunId.of('run_3'),
            taskId: TaskId.of('task_3'),
            beganAt: at(-1),
            note: 'Failed after hand-over',
            output: '  ',
            steps: [],
          },
        ],
      }),
    ).toThrow(InvalidPatternError);
    expect(() =>
      checksFindingOf({
        namedTasks: [
          { taskId: TaskId.of('task_3'), name: 'Login redirect' },
          { taskId: TaskId.of('task_3'), name: 'Login redirect' },
        ],
      }),
    ).toThrow(InvalidPatternError);
    expect(() =>
      checksFindingOf({
        namedTasks: [{ taskId: TaskId.of('task_3'), name: ' ' }],
      }),
    ).toThrow(InvalidPatternError);
    expect(() =>
      checksFindingOf({
        tasks: 1,
        runs: 1,
        namedTasks: [
          { taskId: TaskId.of('task_3'), name: 'Login redirect' },
          { taskId: TaskId.of('task_2'), name: 'Billing export' },
        ],
      }),
    ).toThrow(InvalidPatternError);
  });

  it('forgets the name and examples of a deleted task', () => {
    const forgot = checksFound().forgot(TaskId.of('task_3'), NOW);

    expect(
      findingIn(forgot)?.examples.map((each) => each.taskId.value),
    ).toEqual(['task_2']);
    expect(findingIn(forgot)?.shownFacts).toContainEqual({
      label: 'Tasks',
      value: 'Billing export and 2 more',
    });
  });

  it('comes back from a dismissal on twice its threshold in tasks after it, or once the dismissal ends', () => {
    const dismissed = checksFound().dismissed(UserId.of('user_1'), NOW);
    const onTasks = (tasks: number, from = at(1)) =>
      checksFindingOf({
        measure: { value: tasks, threshold: 3, unit: 'tasks', currency: null },
        runs: tasks,
        tasks,
        from,
        to: at(2),
      });

    expect(dismissed.measured(onTasks(5), at(2), true).state).toBe('dismissed');
    expect(dismissed.measured(onTasks(6), at(2), true).state).toBe('surfaced');
    expect(dismissed.measured(onTasks(8, at(-3)), at(2), true).state).toBe(
      'dismissed',
    );
    expect(
      dismissed.measured(checksFindingOf(), at(DISMISSED_FOR_MS / DAY_MS), true)
        .state,
    ).toBe('surfaced');
  });

  it('opens again once resolved only on failures after its fix', () => {
    const resolved = checksFixing().settledBy({ kind: 'under' }, at(14));

    expect(resolved.state).toBe('resolved');
    expect(resolved.measured(checksFindingOf(), at(15), true)).toBe(resolved);
    expect(
      resolved.measured(
        checksFindingOf({ from: at(14.5), to: at(15) }),
        at(15),
        true,
      ).state,
    ).toBe('surfaced');
  });
});

const MEMORY_ID = 'memory_pnpm';

const memoryFinding = (change: Partial<UsageFindingParts> = {}) =>
  findingOf({
    detector: 'ineffective-memory',
    subject: MEMORY_ID,
    summary:
      'delivery/implementation/pnpm-in-web does not help runs at Implementation',
    measure: { value: 14, threshold: 10, unit: 'runs briefed', currency: null },
    runs: 14,
    tasks: 4,
    agentFingerprint: null,
    ...change,
  });

describe('a pattern about a memory', () => {
  it('is keyed by its detector, station and memory, and is about a memory', () => {
    const pattern = found(memoryFinding());

    expect(pattern.key).toBe(
      'usage:ineffective-memory:station_build:memory_pnpm',
    );
    expect(pattern.type).toBe('memory');
    expect(pattern.rank(NOW)).toBeCloseTo(1.4);
  });

  it('is found only on 10 runs of 2 tasks', () => {
    expect(() =>
      found(memoryFinding({ runs: 9, measure: memoryFinding().measure })),
    ).toThrow(InvalidPatternError);
    expect(() => found(memoryFinding({ tasks: 1 }))).toThrow(
      InvalidPatternError,
    );
  });

  it('names its memory, and a finding of a detector without subjects names none', () => {
    expect(() => memoryFinding({ subject: null })).toThrow(InvalidPatternError);
    expect(() => memoryFinding({ subject: ' ' })).toThrow(InvalidPatternError);
    expect(() => findingOf({ subject: MEMORY_ID })).toThrow(
      InvalidPatternError,
    );
  });

  const CHANGE = {
    kind: 'memory-change',
    revisionId: MEMORY_ID,
    retirementId: 'retirement_1',
  } as const;
  const PERSON = UserId.of('user_maya');
  const filedNow = () => found(memoryFinding()).filed(CHANGE, NOW);

  it('is filed only to a change of its own memory, and then waits for its review without counting runs', () => {
    const pattern = found(memoryFinding());

    expect(() => pattern.filed({ kind: 'search' }, NOW)).toThrow(
      InvalidPatternError,
    );
    expect(() =>
      pattern.filed({ kind: 'memory', proposalId: MEMORY_ID }, NOW),
    ).toThrow(InvalidPatternError);
    expect(() =>
      pattern.filed({ ...CHANGE, revisionId: 'memory_other' }, NOW),
    ).toThrow(InvalidPatternError);
    expect(() => pattern.filed({ ...CHANGE, retirementId: ' ' }, NOW)).toThrow(
      InvalidPatternError,
    );
    expect(() => pattern.claimedForSearch(NOW)).toThrow(InvalidPatternError);
    expect(() => surfaced().filed(CHANGE, NOW)).toThrow(InvalidPatternError);

    const filed = filedNow();

    expect(filed).toMatchObject({
      state: 'fixing',
      fixingSince: NOW,
      route: CHANGE,
    });
    expect(settlingIn(filed)).toBeNull();
    expect(filed.settledBy({ kind: 'reviewing' }, at(400))).toBe(filed);
  });

  it('settles only by its review, never by runs', () => {
    const filed = filedNow();

    expect(() =>
      filed.settledBy(
        {
          kind: 'waiting',
          progress: { runs: 0, tasks: null, waitingFor: 'runs' },
        },
        at(1),
      ),
    ).toThrow(InvalidPatternError);
    expect(() =>
      filed.settledBy({ kind: 'over', finding: memoryFinding() }, at(1)),
    ).toThrow(InvalidPatternError);

    const costly = found().filed({ kind: 'search' }, NOW);

    expect(() => costly.settledBy({ kind: 'reviewing' }, at(1))).toThrow(
      InvalidPatternError,
    );
    expect(() =>
      costly.settledBy({ kind: 'kept', until: at(90) }, at(1)),
    ).toThrow(InvalidPatternError);
  });

  it('is dismissed by nobody in Spotlight once the team kept the memory, until the memory review holds it', () => {
    const filed = filedNow();
    filed.pullEvents();
    const kept = filed.settledBy({ kind: 'kept', until: at(95) }, at(5));

    expect(kept).toMatchObject({
      state: 'dismissed',
      route: null,
      fixingSince: null,
      dismissal: { by: null, at: at(5), until: at(95) },
      history: { filed: 1, closed: 0, dismissed: 1 },
    });
    expect(settlingIn(kept)).toBeNull();
    expect(kept.pullEvents()).toMatchObject([
      { kind: 'pattern.settled', state: 'dismissed' },
    ]);
  });

  it('comes back only once the memory review stops holding it, however often its memory reaches the runs', () => {
    const kept = filedNow().settledBy({ kind: 'kept', until: at(95) }, at(5));
    const often = memoryFinding({
      from: at(6),
      to: at(94),
      runs: 60,
      measure: {
        value: 60,
        threshold: 10,
        unit: 'runs briefed',
        currency: null,
      },
    });

    expect(kept.measured(often, at(94), true).state).toBe('dismissed');
    expect(kept.measured(memoryFinding(), at(95), true).state).toBe('surfaced');
  });

  it('comes back only after its dismissal when a person dismissed it, however often its memory reaches the runs', () => {
    const dismissed = found(memoryFinding()).dismissed(PERSON, NOW);
    const often = memoryFinding({
      from: at(1),
      to: at(2),
      runs: 60,
      measure: {
        value: 60,
        threshold: 10,
        unit: 'runs briefed',
        currency: null,
      },
    });

    expect(dismissed.measured(often, at(2), true).state).toBe('dismissed');
    expect(
      dismissed.measured(often, at(DISMISSED_FOR_MS / DAY_MS), true).state,
    ).toBe('surfaced');
  });

  it('resolves once its memory change is applied or the memory is gone', () => {
    expect(filedNow().settledBy({ kind: 'under' }, at(1)).state).toBe(
      'resolved',
    );
  });

  it('is fixed by a memory change only when it is about a memory', () => {
    const filed = fieldsOf(filedNow());
    const fixing = fixedOf(filedNow());
    const { evidence } = filed;

    if (evidence.source !== 'usage') {
      throw new Error('the pattern does not come from usage');
    }

    expect(Pattern.rehydrate(filed).route).toEqual(CHANGE);
    expectTypeOf<
      Extract<PatternStage, { kind: 'fixing' }>['route']
    >().toEqualTypeOf<PatternRoute>();
    expectTypeOf<
      Extract<
        Extract<PatternStage, { kind: 'fixing' }>,
        { route: Exclude<PatternRoute, { kind: 'task' | 'search' }> }
      >['configFix']
    >().toEqualTypeOf<null>();
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(found().filed({ kind: 'search' }, NOW)),
        stage: {
          ...fixedOf(searchMerged()),
          route: CHANGE,
          configFix: null,
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...filed,
        stage: {
          ...fixing,
          route: { ...CHANGE, revisionId: 'memory_other' },
          configFix: null,
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...filed,
        stage: {
          ...fixing,
          route: { ...CHANGE, retirementId: ' ' },
          configFix: null,
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...filed,
        evidence: {
          ...evidence,
          settling: { runs: 0, tasks: null, waitingFor: 'runs' },
        },
      }),
    ).toThrow(InconsistentStateError);
  });

  it('is never about a memory when it comes from corrections, and its type follows its detector', () => {
    const fields = fieldsOf(found(memoryFinding()));

    expect(() => Pattern.rehydrate({ ...fields, type: 'station' })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      Pattern.rehydrate({ ...fieldsOf(surfaced()), type: 'memory' }),
    ).toThrow(InconsistentStateError);
  });

  const HELD_UNTIL = at(90);
  const KEPT = { kind: 'kept', until: HELD_UNTIL } as const;

  it('goes back to watching while a change of its memory waits for the team, and tells the inbox', () => {
    const shown = found(memoryFinding());
    shown.pullEvents();
    const held = shown.heldBy({ kind: 'reviewing' }, at(1));

    expect(held).toMatchObject({ state: 'watching', surfacedAt: null });
    expect(held.isListed).toBe(false);
    expect(held.pullEvents()).toMatchObject([
      { kind: 'pattern.settled', state: 'held' },
    ]);
    expect(held.heldBy({ kind: 'reviewing' }, at(2))).toBe(held);
    expect(filedNow().heldBy({ kind: 'reviewing' }, at(1)).state).toBe(
      'fixing',
    );
  });

  it('does not surface while it is held, and surfaces once nothing holds it', () => {
    const watching = found(memoryFinding(), false);

    expect(
      watching
        .measured(memoryFinding(), at(1), false)
        .heldBy({ kind: 'reviewing' }, at(1)).state,
    ).toBe('watching');
    expect(
      watching
        .measured(memoryFinding(), at(1), true)
        .heldBy({ kind: 'none' }, at(1)).state,
    ).toBe('surfaced');
  });

  it('is dismissed by nobody in Spotlight once the team kept its memory, until the review holds it, from watching or surfaced', () => {
    for (const pattern of [
      found(memoryFinding()),
      found(memoryFinding(), false),
    ]) {
      expect(pattern.heldBy(KEPT, at(1))).toMatchObject({
        state: 'dismissed',
        dismissal: { by: null, at: at(1), until: HELD_UNTIL },
        history: { dismissed: 1, closed: 0 },
      });
    }
  });

  it('stays dismissed at least until the review holds its memory, and counts no second dismissal', () => {
    const early = found(memoryFinding()).dismissed(PERSON, NOW, 'Noise');
    const later = { ...KEPT, until: at(DISMISSED_FOR_MS / DAY_MS + 10) };
    const extended = early.heldBy(later, at(1));

    expect(extended).toMatchObject({
      state: 'dismissed',
      dismissal: { by: PERSON, until: later.until, reason: 'Noise' },
      history: { dismissed: 1 },
    });
    expect(extended.heldBy(KEPT, at(2))).toBe(extended);
    expect(filedNow().heldBy(KEPT, at(1)).state).toBe('fixing');
  });

  it('is held by a memory review only when it is about a memory', () => {
    expect(() => found().heldBy({ kind: 'none' }, NOW)).toThrow(
      InvalidPatternError,
    );
  });
});

describe('a pattern whose fix changed the station config', () => {
  const filed = () =>
    Pattern.ofCorrection({
      id: PatternId.of('pattern_config'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key: 'key-of-config',
      summary: 'Agents call bash instead of Bash',
      type: 'codebase',
      member: member('task_1'),
      surfaces: true,
    })
      .joined(member('task_1'), true)
      .joined(member('task_2'), true)
      .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, NOW);
  const SKILL_FILE = 'skills/core/tidepool-conventions/SKILL.md';
  const merged = () => filed().merged(NOW, [SKILL_FILE]);
  // A config whose tidepool-conventions skill has the files named by the fingerprint, and whose other parts change with other.
  const configOf = (fingerprint: string | null, other = 'same') => ({
    agentFingerprint: fingerprint === null ? null : `${fingerprint}:${other}`,
    config:
      fingerprint !== null
        ? {
            prompt: `prompt ${other}`,
            skills: [
              { key: 'tidepool-conventions', hash: fingerprint },
              { key: 'grafana', hash: other },
            ],
            settings: `settings ${other}`,
          }
        : null,
  });
  const ran = (fingerprint: string | null, days: number, other = 'same') => ({
    beganAt: at(days),
    ...configOf(fingerprint, other),
  });
  const BEFORE = configOf('fp_old');
  // Runs on the old config soon after the merge, which can come before a person applies it.
  const EARLY = {
    before: BEFORE,
    since: [ran('fp_old', 1), ran(null, 0.5), ran('fp_old', 0.1)],
  };
  // And a run on the old config once the time is up.
  const OLD = { before: BEFORE, since: [ran('fp_old', 3), ...EARLY.since] };
  const SKILL = [{ kind: 'skill' as const, key: 'tidepool-conventions' }];

  it('checks the config of the station once its fix merges, and only for a fix of the config', () => {
    expect(merged().state).toBe('fixing');
    expect(merged().checksConfigFix).toBe(true);
    expect(merged().configFix).toEqual({
      mergedAt: NOW,
      files: [SKILL_FILE],
      unappliedAt: null,
      unappliedParts: null,
    });
    expect(filed().merged(NOW).configFix).toBeNull();
    expect(filed().merged(NOW).checksConfigFix).toBe(false);
  });

  it('keeps fixing until a run that begins once the time is up shows the config, also on a quiet station', () => {
    const fixing = merged();

    expect(fixing.stationConfigRead(EARLY, at(2))).toBe(fixing);
    expect(fixing.stationConfigRead(EARLY, at(10))).toBe(fixing);
    expect(
      fixing.stationConfigRead({ before: BEFORE, since: [] }, at(10)),
    ).toBe(fixing);
  });

  it('does not resolve by quiet days while it checks the config, and does once a run shows the new one', () => {
    const quietDay = at(RESOLVED_AFTER_MS / DAY_MS + 1);
    const fixing = merged();

    expect(fixing.quiet(quietDay)).toBe(fixing);
    expect(
      fixing
        .stationConfigRead({ before: BEFORE, since: [ran('fp_new', 1)] }, at(1))
        .quiet(quietDay).state,
    ).toBe('resolved');
  });

  it('stops checking once a run uses another config, or when no earlier run shows the config', () => {
    for (const read of [
      { before: BEFORE, since: [ran('fp_old', 0.5), ran('fp_new', 0.2)] },
      { before: null, since: [ran('fp_old', 3)] },
    ]) {
      const checked = merged().stationConfigRead(read, at(1));

      expect(checked.state).toBe('fixing');
      expect(checked.configFix).toBeNull();
      expect(checked.checksConfigFix).toBe(false);
    }
  });

  it('waits for the team again when the runs still use the old config three days after the merge, and keeps when the fix merged', () => {
    const unapplied = merged().stationConfigRead(OLD, at(3));

    expect(unapplied.state).toBe('surfaced');
    expect(unapplied.route).toBeNull();
    expect(unapplied.fixingSince).toBeNull();
    expect(unapplied.configFix).toEqual({
      mergedAt: NOW,
      files: [SKILL_FILE],
      unappliedAt: at(3),
      unappliedParts: SKILL,
    });
    expect(unapplied.history.merged).toBe(1);
    expect(unapplied.pullEvents()).toContainEqual(
      expect.objectContaining({ kind: 'pattern.surfaced' }),
    );
    expect(unapplied.stationConfigRead(OLD, at(4))).toBe(unapplied);
  });

  it('does not take a change to another part of the config for the fix, and names the part the runs still use', () => {
    const otherChange = {
      before: BEFORE,
      since: [ran('fp_old', 3, 'applied later'), ran('fp_old', 1, 'applied')],
    };
    const unapplied = merged().stationConfigRead(otherChange, at(3));

    expect(unapplied.state).toBe('surfaced');
    expect(unapplied.configFix?.unappliedParts).toEqual(SKILL);
  });

  it('checks a fix merged before Spotlight kept its files by the whole agent config, as it did then', () => {
    const fixing = merged();
    const legacy = Pattern.rehydrate({
      ...fieldsOf(fixing),
      stage: {
        ...fixedOf(fixing),
        route: TASK_ROUTE,
        fixProofs: [],
        configFix: {
          mergedAt: NOW,
          files: null,
          unappliedAt: null,
          unappliedParts: null,
        },
      },
    });
    const otherChange = {
      before: BEFORE,
      since: [ran('fp_old', 3, 'applied later')],
    };
    const unapplied = legacy.stationConfigRead(OLD, at(3));

    expect(legacy.stationConfigRead(otherChange, at(3)).configFix).toBeNull();
    expect(unapplied.state).toBe('surfaced');
    expect(unapplied.configFix?.unappliedParts).toBeNull();
  });

  it('forgets the unapplied fix once the team files the pattern again or dismisses it', () => {
    const unapplied = merged().stationConfigRead(OLD, at(3));

    expect(
      unapplied.filed({ kind: 'task', taskId: TaskId.of('task_2') }, at(4))
        .configFix,
    ).toBeNull();
    expect(
      unapplied.dismissed(UserId.of('user_1'), at(4)).configFix,
    ).toBeNull();
  });

  it('keeps a config fix only while fixing by a task, or once unapplied while it waits for the team', () => {
    const unapplied = {
      mergedAt: NOW,
      files: [SKILL_FILE],
      unappliedAt: at(3),
      unappliedParts: SKILL,
    };
    const fixing = merged();
    const waiting = fixing.stationConfigRead(OLD, at(3));

    expectTypeOf<
      Extract<PatternStage, { configFix: unknown }>['kind']
    >().toEqualTypeOf<'surfaced' | 'fixing'>();
    expectTypeOf<
      Extract<
        PatternStage,
        { route: { kind: 'task' }; kind: 'fixing' }
      >['configFix']
    >().toEqualTypeOf<CheckedConfigFix | null>();
    expectTypeOf<
      Extract<CheckedConfigFix, { unappliedParts: unknown[] }>
    >().toBeNever();
    expectTypeOf<
      Extract<PatternConfigFix, { files: null; unappliedParts: unknown[] }>
    >().toBeNever();
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(waiting),
        stage: {
          ...waitingOf(waiting),
          configFix: { ...unapplied, mergedAt: at(4) },
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(fixing),
        stage: {
          ...fixedOf(fixing),
          route: TASK_ROUTE,
          fixProofs: [],
          configFix: {
            mergedAt: NOW,
            files: [],
            unappliedAt: null,
            unappliedParts: null,
          },
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(waiting),
        stage: {
          ...waitingOf(waiting),
          configFix: { ...unapplied, unappliedParts: [] },
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(
      Pattern.rehydrate(fieldsOf(merged().stationConfigRead(OLD, at(3))))
        .configFix,
    ).toEqual(unapplied);
  });
});

describe('the maintenance slot of a pattern', () => {
  const filed = () => {
    const pattern = surfaced().filed(TASK_ROUTE, NOW);
    pattern.pullEvents();
    return pattern;
  };

  it('frees once its task is deleted, completes, or every correction is forgotten', () => {
    const forgot = ['task_1', 'task_2']
      .map(TaskId.of)
      .reduce((left, taskId) => left.forgot(taskId, NOW), filed());

    for (const freed of [
      filed().abandoned(NOW),
      filed().taskCompleted([], at(1), null),
      forgot,
    ]) {
      expect(freed.holdsSlot && !freed.isWithdrawn).toBe(false);
      expect(freed.pullEvents()).toContainEqual(
        expect.objectContaining({
          kind: 'pattern.slot-freed',
          lineId: freed.lineId,
        }),
      );
    }
  });

  it('frees once its agent hands the task back with the cause elsewhere, and waits for the team with why, not filed again by itself (DOP-9)', () => {
    const taskId = TaskId.of('task_fix');
    const handed = filed().handedBack(
      taskId,
      '  The cause is a prompt.  ',
      at(1),
    );

    expect(handed).toMatchObject({
      state: 'surfaced',
      holdsSlot: false,
      filesAutomatically: false,
      handBack: { at: at(1), taskId, reason: 'The cause is a prompt.' },
    });
    expect(kinds(handed)).toEqual(
      expect.arrayContaining(['pattern.slot-freed', 'pattern.surfaced']),
    );
    expect(filed().handedBack(TaskId.of('task_other'), 'x', at(1)).state).toBe(
      'filed',
    );
    expect(handed.handedBack(taskId, 'again', at(2))).toBe(handed);
    expect(filed().handedBack(taskId, ' ', at(1)).handBack?.reason).toBe(
      'The agent gave no reason.',
    );
  });

  it('drops the hand-back once a person files it again', () => {
    const again = filed()
      .handedBack(TaskId.of('task_fix'), 'The cause is a prompt.', at(1))
      .filed(TASK_ROUTE, at(2));

    expect(again.state).toBe('filed');
    expect(again.handBack).toBeNull();
  });

  it('frees nothing it did not hold', () => {
    const pattern = surfaced();
    pattern.pullEvents();

    expect(kinds(pattern.dismissed(UserId.of('user_maya'), NOW))).not.toContain(
      'pattern.slot-freed',
    );
    expect(kinds(surfaced().filed(TASK_ROUTE, NOW))).not.toContain(
      'pattern.slot-freed',
    );
  });
});

describe('a usage pattern whose evidence names the station config', () => {
  const MISSING =
    '<tool_use_error>Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.<…>';

  const toolFinding = (error: string, to = NOW) =>
    UsageFinding.of({
      detector: 'failing-tool-call',
      stationId: StationId.of('station_build'),
      subject: JSON.stringify(['bash', null, error]),
      summary: `Implementation runs fail bash on 3 tasks in 14 days: ${error}`,
      proposal: 'Fix what makes bash fail in the runs',
      measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
      runs: 3,
      tasks: 3,
      from: at(-1),
      to,
      agentFingerprint: null,
      facts: [],
      examples: [],
      namedTasks: [],
    });

  const toolPattern = (error = MISSING) =>
    Pattern.ofFinding({
      id: PatternId.of('pattern_bash'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      finding: toolFinding(error),
      now: NOW,
      surfaces: true,
    });

  // A pattern typed by its detector alone, before the evidence was classified.
  const typedAsCode = (pattern: Pattern) =>
    Pattern.rehydrate({ ...fieldsOf(pattern), type: 'codebase' });

  it('is about the station config and goes to a station search', () => {
    const pattern = toolPattern();

    expect(pattern.type).toBe('station');
    expect(pattern.filesTo).toBe('search');
    expect(pattern.filesAutomatically).toBe(false);
    expect(pattern.searchesAutomatically(NOW)).toBe(true);
  });

  it('keeps a type given before the rule until the runs find it again while nothing routes it', () => {
    const old = typedAsCode(toolPattern());

    expect(old.type).toBe('codebase');

    const retyped = old.measured(toolFinding(MISSING, at(1)), at(1), true);

    expect(retyped.type).toBe('station');
    expect(retyped.filesTo).toBe('search');
    expect(old.measured(toolFinding(MISSING), NOW, true).type).toBe('station');
  });

  it('keeps its type while a task routes it', () => {
    const filed = typedAsCode(toolPattern()).filed(TASK_ROUTE, NOW);

    expect(filed.measured(toolFinding(MISSING, at(1)), at(1), true).type).toBe(
      'codebase',
    );
  });

  it('takes the type of its evidence once it comes back from the dismissal its closed pull requests brought', () => {
    const closed = typedAsCode(toolPattern())
      .filed(TASK_ROUTE, NOW)
      .followed([{ merged: false, closed: true }], at(1));
    const over = at(1 + DISMISSED_FOR_MS / DAY_MS);
    const back = closed.measured(toolFinding(MISSING, over), over, true);

    expect(closed.measured(toolFinding(MISSING, at(2)), at(2), true).type).toBe(
      'codebase',
    );
    expect([back.state, back.type, back.filesTo]).toEqual([
      'surfaced',
      'station',
      'search',
    ]);
  });

  it('keeps why the station refused a search Spotlight asked for while it waits, and is asked again when the station said it may take it (R11-P3-27)', () => {
    const retryAt = new Date(NOW.getTime() + 60 * 60 * 1000);
    const refused = toolPattern()
      .claimedForSearch(NOW)
      .searchRefused(
        NOW,
        { reason: 'Search is off for the station.', retryAt },
        NOW,
        null,
      );

    expect(refused.state).toBe('surfaced');
    expect(refused.searchClaimedAt).toBeNull();
    expect(refused.searchRefusal).toEqual({
      at: NOW,
      reason: 'Search is off for the station.',
      retryAt,
    });
    expect(refused.searchesAutomatically(new Date(retryAt.getTime() - 1))).toBe(
      false,
    );
    expect(refused.searchesAutomatically(retryAt)).toBe(true);
    expect(fieldsOf(Pattern.rehydrate(fieldsOf(refused)))).toEqual(
      fieldsOf(refused),
    );

    const filed = refused.claimedForSearch(at(1)).filedToSearch(at(1), at(1));

    expect(filed.searchRefusal).toBeNull();
    expect(() =>
      Pattern.rehydrate({ ...fieldsOf(refused), type: 'codebase' }),
    ).toThrow(InconsistentStateError);
  });

  it('keeps no timer of its own: a refusal at the request limit waits for the reset the station named, whatever the hour, or until it is lifted (R11-P3-27)', () => {
    const late = new Date('2026-10-01T23:30:00.000Z');
    const refused = toolPattern()
      .claimedForSearch(late)
      .searchRefused(
        late,
        {
          reason: 'The station took the most requested tests for today.',
          retryAt: new Date('2026-10-02T00:00:00.000Z'),
        },
        late,
        null,
      );

    expect(
      refused.searchesAutomatically(new Date('2026-10-01T23:59:00.000Z')),
    ).toBe(false);
    expect(
      refused.searchesAutomatically(new Date('2026-10-02T00:00:00.000Z')),
    ).toBe(true);

    const early = toolPattern()
      .claimedForSearch(NOW)
      .searchRefused(
        NOW,
        {
          reason: 'The station took the most requested tests for today.',
          retryAt: new Date(NOW.getTime() + 5 * 60 * 60 * 1000),
        },
        NOW,
        null,
      );

    expect(
      early.searchesAutomatically(new Date(NOW.getTime() + 60 * 60 * 1000)),
    ).toBe(false);

    const lifted = refused.searchRefusalLifted();

    expect(lifted.searchRefusal).toBeNull();
    expect(lifted.searchesAutomatically(late)).toBe(true);
    expect(lifted.searchRefusalLifted()).toBe(lifted);
  });

  it('records a refusal only under the claim that asked, and with a reason', () => {
    const claimed = toolPattern().claimedForSearch(NOW);

    expect(
      claimed.searchRefused(
        at(1),
        { reason: 'refused', retryAt: at(2) },
        at(1),
        null,
      ),
    ).toBe(claimed);
    expect(() =>
      claimed.searchRefused(NOW, { reason: ' ', retryAt: at(2) }, NOW, null),
    ).toThrow(InvalidPatternError);
  });

  it('is not searched by itself again once a search for it ended without a change', () => {
    const ended = toolPattern()
      .claimedForSearch(NOW)
      .filedToSearch(NOW, NOW)
      .searchEnded('No candidate beat the live config.', at(1));

    expect(ended.state).toBe('surfaced');
    expect(ended.searchesAutomatically(at(2))).toBe(false);
  });

  it('is searched by itself again a day after a search for it stopped without a verdict, such as a person’s stop (DOP-11)', () => {
    const filed = toolPattern().claimedForSearch(NOW).filedToSearch(NOW, NOW);
    const stopped = filed.searchEnded(
      'Someone stopped the search before it ended.',
      at(1),
      'retry',
    );
    const atDay = new Date(at(1).getTime() + SEARCH_RESTARTED_AFTER_MS);

    expect(stopped.searchesAutomatically(new Date(atDay.getTime() - 1))).toBe(
      false,
    );
    expect(stopped.searchesAutomatically(atDay)).toBe(true);
    expect(
      filed
        .searchEnded('No candidate beat the live config.', at(1), 'team')
        .searchesAutomatically(atDay),
    ).toBe(false);
  });

  it('stays about the code when the error names no part of the station config', () => {
    const pattern = toolPattern('ls: cannot access docs: No such file');

    expect(pattern.type).toBe('codebase');
    expect(pattern.filesTo).toBe('task');
    expect(pattern.searchesAutomatically(NOW)).toBe(false);
  });
});

describe('a pattern following the config pull request of its search (B2)', () => {
  const MERGE = {
    pullRequest: CONFIG_CHANGE,
    files: ['delivery.tf'],
    mergedAt: at(3),
    basedOn: null,
    fingerprint: null,
    takenAt: null,
  };
  const searching = () => surfacedStation().filed({ kind: 'search' }, NOW);
  const merged = () => searching().configChangeMerged(MERGE);
  const UNDONE = {
    by: PullRequestUrl.of('https://github.com/acme/config/pull/8'),
    reason: 'Builds broke',
  };

  it('is fixing from the merge, with the config change to check, once its search’s change merged', () => {
    const fixing = merged();

    expect(fixing).toMatchObject({
      state: 'fixing',
      fixingSince: at(3),
      awaitsConfigChange: false,
      searchFix: { pullRequest: CONFIG_CHANGE, mergedAt: at(3), verdict: null },
      configFix: {
        mergedAt: at(3),
        files: ['delivery.tf'],
        unappliedAt: null,
        unappliedParts: null,
      },
    });
    expect(fixing.checksConfigFix).toBe(true);
    expect(fixing.history).toMatchObject({ filed: 1, merged: 1, closed: 0 });
    expect(fixing.configChangeMerged({ ...MERGE, mergedAt: at(4) })).toBe(
      fixing,
    );
    expect(Pattern.rehydrate(fieldsOf(fixing)).searchFix).toEqual(
      fixing.searchFix,
    );
  });

  describe('until Spotlight saw the station take the change', () => {
    const KNOWN = {
      ...MERGE,
      basedOn: 'config_live',
      fingerprint: 'config_fix',
    };
    const INCONCLUSIVE = {
      kind: 'inconclusive',
      confidence: 'low',
      before: null,
      after: null,
      pValue: null,
      at: at(20),
    } as const;
    const read = (pattern: Pattern) =>
      pattern.stationConfigRead({ before: null, since: [] }, at(3));
    const waiting = () => read(searching().configChangeMerged(KNOWN));

    it('waits for the take, which no other change can bring', () => {
      expect(waiting().awaitsTake).toBe(true);
      expect(waiting().fixRunsSince).toBeNull();
      expect(waiting().configChangeTaken(CONFIG_CHANGE, at(9))).toMatchObject({
        awaitsTake: false,
        fixRunsSince: at(9),
      });
      expect(
        waiting().configChangeTaken(
          PullRequestUrl.of('https://github.com/acme/config/pull/99'),
          at(9),
        ).awaitsTake,
      ).toBe(true);
      expect(merged()).toMatchObject({ awaitsTake: false, takeUnknown: true });
    });

    it('tells whether the take was seen before a time, was not, or cannot be known', () => {
      const taken = waiting().configChangeTaken(CONFIG_CHANGE, at(9));

      expect(waiting().takeBy(at(31))).toBe('not-seen');
      expect(taken.takeBy(at(31))).toBe('seen');
      expect(taken.takeBy(at(9))).toBe('not-seen');
      expect(merged().takeBy(at(31))).toBe('not-known');
    });

    it('takes a correction as evidence and not as the fix failing', () => {
      const corrected = waiting().joined(member('task_3', at(5)), true);

      expect(corrected.changeJudged(INCONCLUSIVE).state).toBe('fixing');
      expect(
        corrected
          .configChangeTaken(CONFIG_CHANGE, at(4))
          .changeJudged(INCONCLUSIVE).state,
      ).toBe('surfaced');
    });

    it('does not resolve by quiet days, which count from the take when it comes after the merge', () => {
      const late = new Date(at(5).getTime() + RESOLVED_AFTER_MS);

      expect(waiting().quiet(late).state).toBe('fixing');

      const taken = waiting().configChangeTaken(CONFIG_CHANGE, at(5));

      expect(taken.quiet(new Date(late.getTime() - 1)).state).toBe('fixing');
      expect(taken.quiet(late).state).toBe('resolved');
    });

    it('settles on no run', () => {
      const found = searched().configChangeMerged({
        ...KNOWN,
        mergedAt: NOW,
      });

      expect(found.settledBy({ kind: 'under' }, at(5))).toBe(found);
      expect(
        found
          .configChangeTaken(CONFIG_CHANGE, at(3))
          .settledBy({ kind: 'under' }, at(5)).state,
      ).toBe('resolved');
    });

    it('goes back to the team, which has to apply the change, once it was judged not to be seen taken', () => {
      const judged = waiting().changeJudged(
        untakenVerdictOf('not-seen', at(31), false),
      );

      expect(waiting().changeLeftUntaken(at(31)).state).toBe('fixing');
      expect(judged.missedItsTake).toBe(true);
      expect(judged.joined(member('task_3', at(32)), true).state).toBe(
        'fixing',
      );

      const left = judged.changeLeftUntaken(at(32));

      expect(left).toMatchObject({
        state: 'surfaced',
        searchEnd: { at: at(32), waitsFor: 'apply' },
        history: { filed: 1, merged: 1, closed: 0 },
      });
      expect(left.searchFix).toEqual(judged.searchFix);
      expect(
        left.configChangeTaken(CONFIG_CHANGE, at(33)).searchFix?.takenAt,
      ).toEqual(at(33));

      const taken = left.configChangeTaken(CONFIG_CHANGE, at(33));

      expect(taken.awaitsTake).toBe(false);
      expect(taken.searchEnd).toEqual({
        ...left.searchEnd,
        waitsFor: 'applied',
      });
      expect(taken.searchesAutomatically(at(40), true)).toBe(false);
      expect(left.searchResumed(at(40), at(3))).toBe(left);
      expect(Pattern.rehydrate(fieldsOf(left)).searchEnd).toEqual(
        left.searchEnd,
      );
    });

    it('no longer has to apply a change that a person reverted', () => {
      const left = waiting()
        .changeJudged(untakenVerdictOf('not-seen', at(31), false))
        .changeLeftUntaken(at(32));

      left.pullEvents();

      const taken = left.configChangeTaken(CONFIG_CHANGE, at(33));

      for (const each of [left, taken]) {
        const reverted = each.fixReverted(UNDONE, at(34));

        expect(reverted).toMatchObject({
          state: 'surfaced',
          searchEnd: null,
          searchFix: null,
          fixRevert: { at: at(34), by: UNDONE.by, fix: CONFIG_CHANGE },
          history: { filed: 1, merged: 0, closed: 1 },
        });
        expect(reverted.searchesAutomatically(at(40), true)).toBe(false);
        expect(reverted.pullEvents().map((event) => event.kind)).toEqual([
          'pattern.fix-reverted',
        ]);
      }
    });

    it('opens again on a correction from after a take that Spotlight saw only after it heard of the correction', () => {
      const corrected = waiting()
        .changeJudged(untakenVerdictOf('not-seen', at(31), false))
        .joined(member('task_3', at(34)), true);

      expect(corrected.state).toBe('fixing');
      expect(corrected.configChangeTaken(CONFIG_CHANGE, at(33)).state).toBe(
        'surfaced',
      );
      expect(corrected.configChangeTaken(CONFIG_CHANGE, at(35)).state).toBe(
        'fixing',
      );
    });

    it('goes on counting from what Spotlight knew, when its change was judged before Spotlight kept takes', () => {
      const judged = waiting().changeJudged(INCONCLUSIVE);
      const { searchFix } = judged;

      if (searchFix === null) {
        throw new Error('keeps its change');
      }

      const old = Pattern.rehydrate({
        ...fieldsOf(judged),
        searchFix: { ...searchFix, liveSince: at(4) },
      });

      expect(old).toMatchObject({ awaitsTake: false, fixRunsSince: at(4) });
      expect(old.joined(member('task_3', at(5)), true).state).toBe('surfaced');

      const helped = Pattern.rehydrate({
        ...fieldsOf(waiting().joined(member('task_3', at(5)), true)),
        searchFix: {
          ...searchFix,
          liveSince: at(4),
          verdict: { ...INCONCLUSIVE, kind: 'helped' },
        },
      });

      expect(helped.configChangeTaken(CONFIG_CHANGE, at(4)).state).toBe(
        'fixing',
      );

      // Judged before Spotlight knew when the station took it.
      const unknown = Pattern.rehydrate({
        ...fieldsOf(helped),
        searchFix: {
          ...searchFix,
          liveSince: null,
          verdict: { ...INCONCLUSIVE, kind: 'helped' },
        },
      });
      const taken = unknown.configChangeTaken(CONFIG_CHANGE, at(4));

      expect(taken.state).toBe('fixing');
      expect(taken.joined(member('task_4', at(6)), true).state).toBe(
        'surfaced',
      );
    });
  });

  it('counts its fix’s runs from when Spotlight saw the station take the change, on its own clock, and only for the change it merged (R11-P1-73)', () => {
    const seen = at(4);
    const applied = at(5);
    const fixing = searching().configChangeMerged({
      ...MERGE,
      basedOn: 'config_live',
      fingerprint: 'config_fix',
      takenAt: seen,
    });

    expect(fixing.fixRunsSince).toEqual(seen);
    expect(
      fixing.configChangeTaken(CONFIG_CHANGE, applied).fixRunsSince,
    ).toEqual(applied);
    expect(
      fixing.configChangeTaken(
        PullRequestUrl.of('https://github.com/acme/config/pull/99'),
        applied,
      ),
    ).toBe(fixing);
    const unkept = merged();

    expect(unkept.fixRunsSince).toBeNull();
    expect(unkept.configChangeTaken(CONFIG_CHANGE, applied)).toBe(unkept);
  });

  it('says its verdict is due until it is recorded, and what vouched for the change when a canary did (DOP-28)', () => {
    expect(searching().verdictDue).toBeNull();
    expect(merged().verdictDue).toEqual({
      fix: merged().searchFix,
      by: new Date(at(3).getTime() + CHANGE_VERDICT_WINDOW_MS),
      vouchedBy: null,
    });
    expect(
      searching()
        .canaryConcluded({
          pullRequest: CONFIG_CHANGE,
          verdict: 'helped',
          confidence: 'medium',
          at: at(2),
          from: 'canary',
        })
        .configChangeMerged(MERGE).verdictDue?.vouchedBy,
    ).toBe('canary');
    expect(
      merged().changeJudged({
        kind: 'helped',
        confidence: 'medium',
        before: { count: 3, runs: 40 },
        after: { count: 0, runs: 40 },
        pValue: 0.01,
        at: at(31),
      }).verdictDue,
    ).toBeNull();
  });

  it('restarts settling at the merge for a pattern found in usage', () => {
    const fixing = searchMerged();

    expect(fixing.fixingSince).toEqual(NOW);
    expect(settlingIn(fixing)).toEqual(settlingIn(searched()));
  });

  it('keeps a correction from between the merge and the station taking the change as evidence, and opens again on one from after', () => {
    const inconclusive = searching()
      .configChangeMerged({
        ...MERGE,
        basedOn: 'config_live',
        fingerprint: 'config_fix',
        takenAt: at(6),
      })
      .joined(member('task_3', at(5)), true)
      .changeJudged({
        kind: 'inconclusive',
        confidence: 'medium',
        before: { count: 3, runs: 40 },
        after: { count: 1, runs: 40 },
        pValue: null,
        at: at(20),
      });

    expect(inconclusive.state).toBe('fixing');
    const kept = inconclusive.joined(member('task_4', at(6)), true);

    expect(kept.state).toBe('fixing');
    expect(kept.members).toHaveLength(inconclusive.members.length + 1);
    expect(kept.joined(member('task_5', at(7)), true).state).toBe('surfaced');
  });

  it('takes corrections before the merge as evidence and after it as a recurrence', () => {
    const before = searching().joined(member('task_3', at(1)), true);

    expect(before.state).toBe('fixing');
    expect(before.members).toHaveLength(4);
    expect(merged().joined(member('task_3', at(4)), true).state).toBe('fixing');
  });

  it('leaves a recurrence after the merge to the before/after verdict, and opens again on one that is not helped (DOP-25)', () => {
    const recurred = merged().joined(member('task_3', at(4)), true);
    const verdict = {
      confidence: 'medium',
      before: { count: 3, runs: 40 },
      after: { count: 1, runs: 40 },
      pValue: 0.2,
      at: at(31),
    } as const;

    expect(recurred.state).toBe('fixing');
    expect(recurred.changeJudged({ ...verdict, kind: 'helped' }).state).toBe(
      'fixing',
    );
    for (const kind of [
      'worse',
      'no-effect',
      'inconclusive',
      'unmeasured',
    ] as const) {
      const judged = recurred.changeJudged({ ...verdict, kind });

      expect(judged.state).toBe('surfaced');
      expect(judged.searchFix?.verdict?.kind).toBe(kind);
    }
    expect(
      merged().changeJudged({ ...verdict, kind: 'inconclusive' }).state,
    ).toBe('fixing');
    expect(merged().changeJudged({ ...verdict, kind: 'no-effect' }).state).toBe(
      'surfaced',
    );
    expect(
      merged().changeJudged({
        ...verdict,
        kind: 'worse',
        counts: 'station-corrections',
      }).state,
    ).toBe('fixing');
    expect(
      recurred
        .changeJudged({ ...verdict, kind: 'helped' })
        .joined(member('task_4', at(32)), true).state,
    ).toBe('surfaced');
  });

  it('resolves only after 30 days without a correction, counting one its verdict left it fixing on', () => {
    const helped = merged()
      .stationConfigRead({ before: null, since: [] }, at(4))
      .joined(member('task_3', at(20)), true)
      .changeJudged({
        kind: 'helped',
        confidence: 'medium',
        before: { count: 30, runs: 40 },
        after: { count: 1, runs: 40 },
        pValue: null,
        at: at(31),
      });

    expect(helped.quiet(at(49)).state).toBe('fixing');
    expect(helped.quiet(at(50)).state).toBe('resolved');
  });

  it('reopens on a worse verdict with the verdict’s own events, marked so lessons learn from the verdict alone (DOP-25)', () => {
    const recurred = merged().joined(member('task_3', at(4)), true);
    recurred.pullEvents();

    const events = recurred
      .changeJudged({
        kind: 'worse',
        confidence: 'medium',
        before: { count: 1, runs: 100 },
        after: { count: 9, runs: 100 },
        pValue: 0.01,
        at: at(31),
      })
      .pullEvents();

    expect(events.map((each) => each.kind)).toEqual([
      'pattern.change-judged',
      'pattern.surfaced',
      'pattern.reopened',
      'pattern.change-worse',
    ]);
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'pattern.reopened', byVerdict: true }),
    );
  });

  it('names its worse change for a revert until it is searched again (R11-P3-45)', () => {
    const verdict = {
      confidence: 'medium',
      before: { count: 1, runs: 100 },
      after: { count: 9, runs: 100 },
      pValue: 0.01,
      at: at(31),
    } as const;
    const worse = merged()
      .joined(member('task_3', at(4)), true)
      .changeJudged({ ...verdict, kind: 'worse' });

    expect(worse.worseChange).toEqual(worse.searchFix?.pullRequest);
    expect(worse.worseChange).not.toBeNull();
    expect(
      merged().changeJudged({ ...verdict, kind: 'no-effect' }).worseChange,
    ).toBeNull();
    expect(merged().worseChange).toBeNull();
  });

  it('reopens a recurred pattern on a not-exercised verdict unmarked, so lessons learn from the recurrence (DOP-51)', () => {
    const recurred = merged().joined(member('task_3', at(4)), true);
    recurred.pullEvents();

    const events = recurred
      .changeJudged({
        kind: 'not-exercised',
        confidence: 'low',
        before: { count: 1, runs: 100 },
        after: { count: 0, runs: 0 },
        pValue: null,
        at: at(31),
      })
      .pullEvents();

    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'pattern.reopened', byVerdict: false }),
    );
  });

  it('waits for its search, and its search ends, only until the change merged', () => {
    expect(searching().waitsForSearch(NOW)).toBe(true);
    expect(merged().waitsForSearch(NOW)).toBe(false);
    expect(merged().waitsForSearchAt(StationId.of('station_build'))).toBe(
      false,
    );
    expect(merged().keepsMembers).toBe(true);
    expect(merged().searchEnded('A person closed it.', at(4)).state).toBe(
      'fixing',
    );
  });

  it('goes back to the team, not searched again by itself, once its merged change is undone', () => {
    const reverted = merged().fixReverted(UNDONE, at(5));

    expect(reverted).toMatchObject({
      state: 'surfaced',
      route: null,
      fixRevert: {
        at: at(5),
        by: UNDONE.by,
        reason: 'Builds broke',
        fix: CONFIG_CHANGE,
      },
    });
    expect(reverted.history).toMatchObject({ merged: 0, closed: 1 });
    expect(reverted.searchesAutomatically(at(6))).toBe(false);
    expect(reverted.searchFix).toBeNull();
    expect(Pattern.rehydrate(fieldsOf(reverted)).fixRevert).toEqual(
      reverted.fixRevert,
    );

    const byApply = merged().fixReverted(
      { by: null, reason: 'An apply undid it.' },
      at(5),
    );

    expect(byApply.fixRevert).toMatchObject({ by: null, fix: CONFIG_CHANGE });
    expect(searching().fixReverted(UNDONE, at(5)).state).toBe('fixing');
  });

  it('is undone also once resolved', () => {
    const resolved = searchMerged().settledBy({ kind: 'under' }, at(1));

    expect(resolved.fixReverted(UNDONE, at(2)).state).toBe('surfaced');
  });

  it('keeps the window before its change merged as read on the most runs, until judged (DOP-25)', () => {
    const read = merged().changeBaselineRead({ count: 16, runs: 16 });

    expect(read.searchFix?.before).toEqual({ count: 16, runs: 16 });
    expect(read.changeBaselineRead({ count: 2, runs: 4 })).toBe(read);
    expect(
      read.changeBaselineRead({ count: 17, runs: 20 }).searchFix?.before,
    ).toEqual({ count: 17, runs: 20 });
    const open = searching();

    expect(open.changeBaselineRead({ count: 1, runs: 1 })).toBe(open);
  });

  it('suggests reverting a change the pattern came back more often after, and only that', () => {
    const worse = {
      kind: 'worse',
      confidence: 'medium',
      before: { count: 1, runs: 100 },
      after: { count: 9, runs: 100 },
      pValue: 0.01,
      at: at(31),
    } as const;

    expect(merged().changeJudged(worse).pullEvents()).toContainEqual(
      expect.objectContaining({
        kind: 'pattern.change-worse',
        pullRequest: CONFIG_CHANGE,
        before: '1 in 100 runs',
        after: '9 in 100 runs',
      }),
    );
    expect(
      merged()
        .changeJudged({ ...worse, kind: 'helped' })
        .pullEvents()
        .some((each) => each.kind === 'pattern.change-worse'),
    ).toBe(false);
  });

  it('keeps why its search’s pull request waits for the file only while the change has not merged (DOP-15)', () => {
    const block = { since: NOW, reason: 'It waits for the file.' };
    const blocked = searching().searchPullRequestBlocked(block);

    expect(blocked).toMatchObject({ state: 'fixing', searchBlock: block });
    expect(blocked.searchPullRequestBlocked({ ...block })).toBe(blocked);
    expect(blocked.searchPullRequestOpen(null).searchBlock).toBeNull();
    expect(blocked.configChangeMerged(MERGE).searchBlock).toBeNull();
    expect(
      blocked.searchEnded('Spotlight gave the pick up.', at(4)).searchBlock,
    ).toBeNull();
    expect(merged().searchPullRequestBlocked(block).searchBlock).toBeNull();
    expect(Pattern.rehydrate(fieldsOf(blocked)).searchBlock).toEqual(block);
  });

  it('keeps the config pull request its search opened only while the change has not merged (R10-28)', () => {
    const opened = searching().searchPullRequestOpen(CONFIG_CHANGE);

    expect(opened.searchPullRequest).toEqual(CONFIG_CHANGE);
    expect(opened.searchPullRequestOpen(CONFIG_CHANGE)).toBe(opened);
    const unopened = searching();

    expect(unopened.searchPullRequestOpen(null)).toBe(unopened);
    expect(Pattern.rehydrate(fieldsOf(opened)).searchPullRequest).toEqual(
      CONFIG_CHANGE,
    );
    expect(
      opened.searchPullRequestBlocked({ since: NOW, reason: 'It waits.' })
        .searchPullRequest,
    ).toBeNull();
    expect(opened.configChangeMerged(MERGE).searchPullRequest).toBeNull();
    expect(
      opened.searchEnded('Spotlight gave the pick up.', at(4))
        .searchPullRequest,
    ).toBeNull();
    expect(
      merged().searchPullRequestOpen(CONFIG_CHANGE).searchPullRequest,
    ).toBeNull();
  });

  it('records the newest canary of its search’s pull request with its verdict and confidence, until it goes to another search', () => {
    const passed = searching().canaryConcluded({
      pullRequest: CONFIG_CHANGE,
      verdict: 'helped',
      confidence: 'medium',
      at: at(5),
      from: 'canary',
    });

    expect(passed.canaryVerdict).toEqual({
      pullRequest: CONFIG_CHANGE,
      kind: 'helped',
      confidence: 'medium',
      at: at(5),
      from: 'canary',
    });
    expect(
      passed.canaryConcluded({
        pullRequest: CONFIG_CHANGE,
        verdict: 'hurt',
        confidence: 'high',
        at: at(4),
        from: 'canary',
      }),
    ).toBe(passed);
    expect(
      passed.canaryConcluded({
        pullRequest: CONFIG_CHANGE,
        verdict: 'hurt',
        confidence: 'high',
        at: at(6),
        from: 'canary',
      }).canaryVerdict,
    ).toMatchObject({ kind: 'hurt', at: at(6) });
    expect(
      searching().canaryConcluded({
        pullRequest: CONFIG_CHANGE,
        verdict: 'hurt',
        confidence: 'high',
        at: at(6),
        from: 'canary',
      }).canaryVerdict?.kind,
    ).toBe('hurt');
    expect(Pattern.rehydrate(fieldsOf(passed)).canaryVerdict).toEqual(
      passed.canaryVerdict,
    );
    expect(
      surfacedStation().canaryConcluded({
        pullRequest: CONFIG_CHANGE,
        verdict: 'helped',
        confidence: 'high',
        at: at(5),
        from: 'canary',
      }).canaryVerdict,
    ).toBeNull();
  });

  it('knows its change merged as an unused skill’s removal without a canary, and words a worse verdict on the station’s corrections (DOP-16)', () => {
    const vouched = searching()
      .canaryConcluded({
        pullRequest: CONFIG_CHANGE,
        verdict: 'helped',
        confidence: 'medium',
        at: at(1),
        from: 'unused-removal',
      })
      .configChangeMerged(MERGE);

    expect(vouched.fixRemovedUnusedSkills).toBe(true);
    expect(vouched.watchesStationHarm).toBe(true);
    expect(searching().watchesStationHarm).toBe(false);
    expect(merged().watchesStationHarm).toBe(false);
    // What its change's windows count picks the verdict's test (R11-P3-35).
    expect(vouched.recurrenceBasis).toBe('runs');
    expect(merged().recurrenceBasis).toBe('recurrences');
    expect(
      aToolCallPattern({
        id: 'pattern_usage',
        detector: 'failing-tool-call',
        command: 'Skill',
        tasks: ['task_a', 'task_b', 'task_c', 'task_d'],
        at: at(0),
      }).recurrenceBasis,
    ).toBe('runs');
    expect(vouched.canaryVerdict).toMatchObject({
      kind: 'helped',
      confidence: 'medium',
      from: 'unused-removal',
    });
    expect(merged().fixRemovedUnusedSkills).toBe(false);
    expect(
      vouched
        .changeJudged({
          kind: 'worse',
          confidence: 'medium',
          before: { count: 3, runs: 700 },
          after: { count: 30, runs: 700 },
          pValue: 0.001,
          at: at(31),
          counts: 'station-corrections',
        })
        .pullEvents(),
    ).toContainEqual(
      expect.objectContaining({
        kind: 'pattern.change-worse',
        counts: 'station-corrections',
      }),
    );
  });

  it('keeps one before/after verdict on its change, across a reopen and a dismissal, until it goes to another search', () => {
    const verdict = {
      kind: 'helped',
      confidence: 'medium',
      before: { count: 4, runs: 100 },
      after: { count: 0, runs: 100 },
      pValue: 0.0625,
      at: at(31),
    } as const;
    const judged = merged().changeJudged(verdict);

    expect(judged.searchFix?.verdict).toEqual(verdict);
    expect(judged.changeJudged({ ...verdict, kind: 'worse' })).toBe(judged);
    expect(searching().changeJudged(verdict).searchFix).toBeNull();

    const reopened = judged.joined(member('task_3', at(32)), true);

    expect(reopened.searchFix?.verdict).toEqual(verdict);
    expect(reopened.filed({ kind: 'search' }, at(33)).searchFix).toBeNull();
    expect(reopened.dismissed(UserId.of('user_1'), at(33)).searchFix).toEqual(
      judged.searchFix,
    );
    expect(Pattern.rehydrate(fieldsOf(judged)).searchFix).toEqual(
      judged.searchFix,
    );
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(judged),
        searchFix: {
          ...MERGE,
          liveSince: null,
          verdict: { ...verdict, at: at(2) },
        },
      }),
    ).toThrow(InconsistentStateError);
  });

  it('counts its corrections in a window, and none of a pattern found in usage', () => {
    const fixing = merged().joined(member('task_3', at(4)), true);

    expect(fixing.recurrencesBetween(at(-1), at(3))).toBe(3);
    expect(fixing.recurrencesBetween(at(3), at(5))).toBe(1);
    expect(searchMerged().recurrencesBetween(at(-30), at(30))).toBeNull();
  });

  it('is fixed since a time exactly when its search’s change merged', () => {
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(searching()),
        stage: { ...fixingOf(searching()), fixingSince: NOW, configFix: null },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(searching()),
        searchFix: {
          pullRequest: MERGE.pullRequest,
          mergedAt: MERGE.mergedAt,
          basedOn: null,
          fingerprint: null,
          takenAt: null,
          liveSince: null,
          verdict: null,
        },
      }),
    ).toThrow(InconsistentStateError);
  });
});

describe('a code pattern whose cause is in the station config (DOP-26, DOP-27)', () => {
  const taskId = TaskId.of('task_fix');
  const NOTE =
    'Station config: drop "do not run the station check" from the Implementation prompt.';
  const handed = (note = NOTE) =>
    checksFound()
      .filed(TASK_ROUTE, NOW)
      .handedBack(taskId, `  ${note} `, at(1));

  it('goes to a station search with the agent’s reason once the agent of its task finds the cause there', () => {
    const pattern = handed();

    expect(pattern).toMatchObject({
      type: 'station',
      state: 'surfaced',
      holdsSlot: false,
      filesAutomatically: false,
      handBack: { at: at(1), taskId, reason: NOTE },
    });
    expect(pattern.searchesAutomatically(at(1))).toBe(true);
    expect(findingIn(pattern)?.configCause).toEqual({
      kind: 'hand-back',
      note: NOTE,
    });
    expect(pattern.pullEvents()).toContainEqual(
      expect.objectContaining({ kind: 'pattern.surfaced', type: 'station' }),
    );
    expect(Pattern.rehydrate(fieldsOf(pattern)).type).toBe('station');
  });

  it('stays about the station config when its detector finds it again, which never shows that cause', () => {
    const again = handed().measured(
      checksFindingOf({ to: at(2) }),
      at(2),
      true,
    );

    expect(again.type).toBe('station');
    expect(findingIn(again)?.configCause).toEqual({
      kind: 'hand-back',
      note: NOTE,
    });
    expect(findingIn(again)?.to).toEqual(at(2));
  });

  it('takes a pattern of corrections to the station config too', () => {
    const pattern = aFiledPattern('pattern_corrected', NOW).handedBack(
      TaskId.of('fix_pattern_corrected'),
      NOTE,
      at(1),
    );

    expect(pattern).toMatchObject({ type: 'station', state: 'surfaced' });
    expect(pattern.searchesAutomatically(at(1))).toBe(true);
    expect(Pattern.rehydrate(fieldsOf(pattern)).type).toBe('station');
  });

  it('keeps the agent’s cause over one the station prompt gives later, which a prompt change can take away', () => {
    const prompted = handed().measured(
      checksFindingOf({
        to: at(2),
        configCause: { kind: 'prompt', quote: 'Do not run the check.' },
      }),
      at(2),
      true,
    );
    const changed = prompted.measured(
      checksFindingOf({ to: at(3) }),
      at(3),
      true,
    );

    for (const pattern of [prompted, changed]) {
      expect(pattern.type).toBe('station');
      expect(findingIn(pattern)?.configCause).toEqual({
        kind: 'hand-back',
        note: NOTE,
      });
    }
  });

  it('stays about the code, waiting for the team, when the agent finds the cause elsewhere', () => {
    const pattern = handed(
      'The cause is the GitHub API, not the station config.',
    );

    expect(pattern).toMatchObject({
      type: 'codebase',
      state: 'surfaced',
      filesAutomatically: false,
    });
    expect(findingIn(pattern)?.configCause).toBeNull();
  });

  it('is about the station config from the start when the station prompt asks for it, and back about the code once it no longer does', () => {
    const quote = 'Do not run the station check before you hand over.';
    const pattern = checksFound(
      checksFindingOf({ configCause: { kind: 'prompt', quote } }),
    );

    expect(pattern.type).toBe('station');
    expect(findingIn(pattern)?.shownFacts).toContainEqual({
      label: 'Cause',
      value: `The station prompt asks for it: “${quote}”`,
    });
    expect(pattern.measured(checksFindingOf(), at(1), true).type).toBe(
      'codebase',
    );
  });
});

describe('linking a pattern to another of the same cause (R7-7)', () => {
  const lead = () => aFiledPattern('pattern_lead', NOW);
  const follower = () => aFiledPattern('pattern_follower', NOW);

  it('keeps the lead and why, and changes nothing for the same link again', () => {
    const linked = follower().linkedTo(lead(), 'Seen on the same 3 tasks', NOW);

    expect(linked.link).toEqual({
      to: PatternId.of('pattern_lead'),
      reason: 'Seen on the same 3 tasks',
      at: NOW,
    });
    expect(linked.linkedTo(lead(), 'Seen on the same 3 tasks', NOW)).toBe(
      linked,
    );
  });

  it('refuses a link to itself, without a reason, or to a pattern a person unlinked it from', () => {
    expect(() => lead().linkedTo(lead(), 'Same', NOW)).toThrow(
      InvalidPatternError,
    );
    expect(() => follower().linkedTo(lead(), ' ', NOW)).toThrow(
      InvalidPatternError,
    );
    expect(() =>
      follower().separated([lead()]).linkedTo(lead(), 'Same', NOW),
    ).toThrow(InvalidPatternError);
  });

  it('drops its link and remembers whom a person unlinked it from, keeping its state', () => {
    const separated = follower()
      .linkedTo(lead(), 'Same', NOW)
      .separated([lead()]);

    expect(separated.link).toBeNull();
    expect(separated.separatedFrom).toEqual([PatternId.of('pattern_lead')]);
    expect(separated.state).toBe('filed');
    expect(separated.separatedBy(lead())).toBe(true);
    expect(lead().separatedBy(separated)).toBe(true);
  });
});

describe('a pattern that goes to the station search of its link (R9)', () => {
  const TASKS = ['task_a', 'task_b', 'task_c', 'task_d'];
  const loop = (station?: string) =>
    aToolCallPattern({
      id: 'pattern_loop',
      detector: 'retry-loop',
      command: 'bash',
      tasks: TASKS,
      at: NOW,
      station,
      promptAsks: 'Run the docs lint again until it passes.',
    });
  const call = () =>
    aToolCallPattern({
      id: 'pattern_call',
      detector: 'failing-tool-call',
      command: 'bash',
      tasks: TASKS,
      at: NOW,
    });
  const searching = () => loop().claimedForSearch(NOW).filedToSearch(NOW, NOW);

  it('leads its search while it asked for it itself and the change has not merged', () => {
    expect(loop().leadsSearch).toBe(false);
    expect(searching().leadsSearch).toBe(true);
    expect(call().searchJoined(searching(), NOW).leadsSearch).toBe(false);
  });

  it('joins only a search that another pattern of its station leads', () => {
    expect(() => call().searchJoined(loop(), NOW)).toThrow(InvalidPatternError);
    expect(() =>
      call().searchJoined(
        loop('station_terms').claimedForSearch(NOW).filedToSearch(NOW, NOW),
        NOW,
      ),
    ).toThrow(InvalidPatternError);
    expect(() =>
      call().searchJoined(call().searchJoined(searching(), NOW), NOW),
    ).toThrow(InvalidPatternError);
    expect(() => searching().searchJoined(searching(), NOW)).toThrow(
      InvalidPatternError,
    );
  });

  it('follows the ask of the pattern that asked, and keeps how the search ended only while it follows one', () => {
    const joined = call().searchJoined(searching(), NOW);
    const ended = joined.searchEnded('No candidate beat the config.', NOW);

    expect(joined.searchAsk.equals(PatternId.of('pattern_loop'))).toBe(true);
    expect(joined.route).toEqual({ kind: 'search' });
    expect(ended.searchEnd?.reason).toBe('No candidate beat the config.');
    expect(() =>
      Pattern.rehydrate({ ...fieldsOf(ended), searchedWith: ended.id }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      Pattern.rehydrate({ ...fieldsOf(ended), searchedWith: null }),
    ).toThrow(InconsistentStateError);
  });

  it('is not filed to a task by itself while the merged change of the search it joined only has to be applied', () => {
    const joined = call().searchJoined(searching(), NOW);

    expect(
      joined.searchEnded('No candidate beat the config.', NOW)
        .filesAutomatically,
    ).toBe(true);

    const left = joined
      .configChangeMerged({
        pullRequest: CONFIG_CHANGE,
        files: null,
        mergedAt: NOW,
        basedOn: null,
        fingerprint: 'config_fix',
        takenAt: null,
      })
      .changeJudged(untakenVerdictOf('not-seen', at(28), false))
      .changeLeftUntaken(at(28));

    expect(left.state).toBe('surfaced');
    expect(left.filesAutomatically).toBe(false);
  });

  it('drops the search it followed once it is filed to a task', () => {
    const filed = call()
      .searchJoined(searching(), NOW)
      .searchEnded('No candidate beat the config.', NOW)
      .filed({ kind: 'task', taskId: TaskId.of('task_fix') }, NOW);

    expect(filed.searchedWith).toBeNull();
    expect(filed.searchAsk.equals(filed.id)).toBe(true);
    expect(filed.searchFix).toBeNull();
  });
});

describe('a station pattern whose run config changed from outside its searches (R11-P2-82)', () => {
  // A scheduled search's config change, merged and seen live after the pattern's last correction at NOW.
  const SCHEDULED = {
    fingerprint: 'config_scheduled',
    basedOn: 'config_found',
    liveSince: at(2),
    pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/970'),
    searchId: 'search_scheduled',
  };
  const UNTIL = at(9);
  const verdict = (kind: 'helped' | 'worse') => ({
    kind,
    confidence: 'medium' as const,
    before: { count: 12, runs: 40 },
    after: { count: 0, runs: 25 },
    pValue: null,
    at: at(4),
  });

  // r11-c's CHANGELOG pattern: refused for budget, with a retry due.
  const refused = () =>
    surfacedStation()
      .claimedForSearch(at(1))
      .searchRefused(
        at(1),
        { reason: 'This search needs 139.00 USD.', retryAt: at(1.5) },
        at(1),
        null,
      );
  const waiting = () => refused().outsideChangeLive(SCHEDULED, [], null, at(3));
  // The station's live run config, made by the scheduled search's pull request.
  const liveOn = (
    fingerprint: string | null,
    aim: readonly PatternId[] | null = null,
  ) => ({ fingerprint, searchId: SCHEDULED.searchId, aim });

  it('waits a week at most on a scheduled search’s change, and keeps its notice open', () => {
    const watched = waiting();

    expect(watched.state).toBe('fixing');
    expect(watched.waitsOnOutsideChange).toBe(true);
    expect(watched.keepsNoticeOpen).toBe(true);
    expect(watched.outsideFix).toEqual({ ...SCHEDULED, until: UNTIL });
    expect(watched.searchRefusal).toBeNull();
    expect(watched.searchesAutomatically(at(3))).toBe(false);
    expect(watched.verdictDue).toBeNull();
    expect(watched.fixRunsSince).toEqual(SCHEDULED.liveSince);
    expect(watched.fixBasedOnRunConfig).toBe('config_found');
    expect(watched.fixBasedOn).toBeNull();
    expect(kinds(watched)).not.toContain('pattern.settled');
    expect(
      Pattern.rehydrate({
        ...fieldsOf(watched),
        outsideChange: watched.outsideChange,
      }).outsideFix,
    ).toEqual({ ...SCHEDULED, until: UNTIL });
  });

  it('is credited to the change only on fewer corrections per run, never on quiet days', () => {
    const watched = waiting();

    expect(watched.quiet(at(60))).toBe(watched);
    expect(watched.outsideChangeMeasured(null, at(4))).toBe(watched);

    const fixed = watched.outsideChangeMeasured(verdict('helped'), at(4));

    expect(fixed.state).toBe('resolved');
    expect(fixed.outsideFix).toEqual({ ...SCHEDULED, until: UNTIL });
    expect(kinds(fixed)).toContain('pattern.settled');
  });

  it('searches once the wait ends unmeasured, and the same change does not hold it again', () => {
    const watched = waiting();

    expect(
      watched.outsideChangeFollowed(liveOn('config_scheduled'), at(8)),
    ).toBe(watched);

    const ended = watched.outsideChangeFollowed(
      liveOn('config_scheduled'),
      UNTIL,
    );

    expect(ended.state).toBe('surfaced');
    expect(ended.outsideFix).toBeNull();
    expect(ended.searchesAutomatically(UNTIL)).toBe(true);
    expect(ended.outsideChangeLive(SCHEDULED, [], null, at(10))).toBe(ended);

    const later = ended.outsideChangeLive(
      { ...SCHEDULED, fingerprint: 'config_later', liveSince: at(10) },
      [],
      null,
      at(10),
    );

    expect(later.waitsOnOutsideChange).toBe(true);
  });

  it('searches at once when the change is reverted, or replaced', () => {
    const watched = waiting();

    for (const live of ['config_found', 'config_other']) {
      const reverted = watched.outsideChangeFollowed(liveOn(live), at(4));

      expect(reverted.state).toBe('surfaced');
      expect(reverted.searchesAutomatically(at(4))).toBe(true);
    }

    // A station Spotlight cannot read waits out the week.
    expect(watched.outsideChangeFollowed(liveOn(null), at(4))).toBe(watched);
  });

  it('searches again when it recurs on the runs after the change, or measures worse', () => {
    const recurred = waiting().joined(member('task_3', at(4)), true);

    expect(recurred.state).toBe('surfaced');
    expect(recurred.searchesAutomatically(at(4))).toBe(true);
    expect(kinds(recurred)).toContain('pattern.reopened');

    const worse = waiting().outsideChangeMeasured(verdict('worse'), at(4));

    expect(worse.state).toBe('surfaced');
    expect(worse.searchesAutomatically(at(4))).toBe(true);
  });

  it('settles a usage pattern by its measure on the runs after the change, and not by an end of comparable runs', () => {
    const change = { ...SCHEDULED, pullRequest: null, searchId: null };
    const watched = found().outsideChangeLive(change, [], null, at(3));

    expect(watched.state).toBe('fixing');
    expect(watched.fixRunsSince).toEqual(change.liveSince);
    expect(watched.settledBy({ kind: 'incomparable' }, at(4))).toBe(watched);
    expect(watched.settledBy({ kind: 'under' }, at(4)).state).toBe('resolved');

    const over = findingOf({
      from: at(2.5),
      to: at(3),
      agentFingerprint: 'config_scheduled',
    });
    const reopened = watched.settledBy(
      { kind: 'over', finding: over },
      at(3),
      at(2.5),
    );

    expect(reopened.state).toBe('surfaced');
    expect(reopened.searchesAutomatically(at(3))).toBe(true);
  });

  it('takes no change seen before its evidence, nor on the run config it was found on, nor after its own search’s, nor one its own search ran on, nor while its search is asked for, nor about the code', () => {
    const pattern = refused();

    expect(
      pattern.outsideChangeLive(
        { ...SCHEDULED, liveSince: NOW },
        [],
        null,
        at(3),
      ),
    ).toBe(pattern);
    expect(
      pattern.outsideChangeLive(
        { ...SCHEDULED, basedOn: 'config_scheduled' },
        [],
        null,
        at(3),
      ),
    ).toBe(pattern);
    expect(
      pattern.outsideChangeLive(SCHEDULED, [pattern.searchAsk], null, at(3)),
    ).toBe(pattern);

    const claimed = surfacedStation().claimedForSearch(at(1));

    expect(claimed.outsideChangeLive(SCHEDULED, [], null, at(3))).toBe(claimed);

    const codebase = surfaced();

    expect(codebase.outsideChangeLive(SCHEDULED, [], null, at(3))).toBe(
      codebase,
    );

    const ranOnIt = surfacedStation()
      .filed({ kind: 'search' }, at(1))
      .searchEnded('No candidate beat the live config.', at(2.5));

    expect(ranOnIt.state).toBe('surfaced');
    expect(ranOnIt.outsideChangeLive(SCHEDULED, [], null, at(3))).toBe(ranOnIt);
  });

  it('takes a search’s change only when the search aimed at it, and leaves one it waits on aimed elsewhere at once (R11-P1-102)', () => {
    const elsewhere = [PatternId.of('pattern_bash')];
    const pattern = refused();

    expect(
      pattern.outsideChangeLive(SCHEDULED, elsewhere, elsewhere, at(3)),
    ).toBe(pattern);
    expect(
      pattern.outsideChangeLive(SCHEDULED, [], [pattern.id], at(3))
        .waitsOnOutsideChange,
    ).toBe(true);

    const released = waiting().outsideChangeFollowed(
      liveOn('config_scheduled', elsewhere),
      at(4),
    );

    expect(released.state).toBe('surfaced');
    expect(released.searchesAutomatically(at(4))).toBe(true);
    expect(released.outsideChangeLive(SCHEDULED, [], null, at(5))).toBe(
      released,
    );
    expect(
      waiting().outsideChangeFollowed(
        liveOn('config_scheduled', [waiting().id]),
        at(4),
      ).waitsOnOutsideChange,
    ).toBe(true);
    // The aim of another search's change, as one live after it, is not this change's.
    expect(
      waiting().outsideChangeFollowed(
        { ...liveOn('config_scheduled', elsewhere), searchId: 'search_other' },
        at(4),
      ).waitsOnOutsideChange,
    ).toBe(true);
  });

  it('keeps its own search’s fix as #1421 settles it', () => {
    const own = searched().configChangeMerged({
      pullRequest: CONFIG_CHANGE,
      files: null,
      mergedAt: NOW,
      basedOn: 'config_found',
      fingerprint: 'config_fix',
      takenAt: at(1),
    });

    expect(own.outsideChangeLive(SCHEDULED, [], null, at(3))).toBe(own);
    expect(own.outsideFix).toBeNull();
    expect(own.fixRunsSince).toEqual(at(1));
    expect(own.fixBasedOn).toBe('config_found');
    expect(own.verdictDue).not.toBeNull();
  });

  it('takes no change while its own search’s change is live, nor once it opened again on the runs after that change', () => {
    const own = searched().configChangeMerged({
      pullRequest: CONFIG_CHANGE,
      files: null,
      mergedAt: NOW,
      basedOn: null,
      fingerprint: null,
      takenAt: at(1),
    });

    expect(own.state).toBe('fixing');
    expect(own.takesOutsideChange).toBe(false);
    expect(own.waitsOnOutsideChange).toBe(false);
    expect(own.outsideChangeFollowed(liveOn('config_other'), at(30))).toBe(own);

    const reopened = own.changeJudged({
      kind: 'no-effect',
      confidence: 'medium',
      before: { count: 8, runs: 40 },
      after: { count: 9, runs: 40 },
      pValue: 0.6,
      at: at(2),
    });

    expect(reopened.state).toBe('surfaced');
    expect(reopened.searchFix).not.toBeNull();
    expect(reopened.takesOutsideChange).toBe(false);
    expect(reopened.outsideChangeLive(SCHEDULED, [], null, at(3))).toBe(
      reopened,
    );
  });

  it('rehydrates no outside change on a pattern about the code', () => {
    expect(() =>
      Pattern.rehydrate({
        ...fieldsOf(surfaced()),
        outsideChange: { ...SCHEDULED, until: UNTIL },
      }),
    ).toThrow(InconsistentStateError);
  });
});
