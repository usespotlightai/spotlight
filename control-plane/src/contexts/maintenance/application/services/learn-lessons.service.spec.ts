import { LearnLessons } from '@maintenance/application/services/learn-lessons.service';
import type { Lesson } from '@maintenance/domain/aggregates/lesson.aggregate';
import { changeOf } from '@maintenance/domain/aggregates/lesson.fake-spec';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternChangeJudged } from '@maintenance/domain/events/pattern-change-judged.event';
import type { LessonRepository } from '@maintenance/domain/repositories/lesson.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { SearchOutcome } from '@maintenance/domain/value-objects/search-outcome';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T10:00:00.000Z');
const PR = 'https://github.com/acme/config/pull/7';
const STATION = StationId.of('station_build');
const PATTERN = PatternId.of('pattern_1');

const memberAt = (task: string) => ({
  correctionId: CorrectionId.of(`correction_${task}`),
  taskId: TaskId.of(task),
  stationId: STATION,
  at: new Date(NOW.getTime() - 60_000),
  by: 'person' as const,
  revert: false,
});

const pattern = Pattern.ofCorrection({
  id: PATTERN,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  key: 'key_1',
  summary: 'Builds drain the queue out of order',
  type: 'station',
  member: memberAt('task_1'),
  surfaces: true,
});

const outcome = (shape: Partial<SearchOutcome> = {}): SearchOutcome => ({
  searchId: 'search_1',
  stationId: STATION,
  patternIds: [PATTERN],
  endedAt: NOW,
  notReplayProvable: null,
  candidates: [
    { change: changeOf('cand_screen'), stage: 'screened-out' },
    { change: changeOf('cand_pick'), stage: 'picked' },
  ],
  pullRequest: null,
  canary: null,
  ...shape,
});

// Lessons kept in memory with their versions, as the store keeps them.
const stored = () => {
  const lessons = new Map<string, Lesson>();
  const all = () => [...lessons.values()];
  const repository = partial<LessonRepository>({
    find: async (id) => lessons.get(id.value) ?? null,
    alikeIn: async (lesson) =>
      all().filter(
        (each) =>
          each.workspaceId.equals(lesson.workspaceId) &&
          each.kind === lesson.kind &&
          each.failureMode === lesson.failureMode &&
          each.component === lesson.component,
      ),
    ofChange: async (patternId, candidateId) =>
      all().find(
        (each) =>
          each.patternId?.equals(patternId) === true &&
          (each.change?.candidateId ?? null) === candidateId,
      ) ?? null,
    ofPattern: async (patternId) =>
      all().filter((each) => each.patternId?.equals(patternId) === true),
    sameKeyAs: async (lesson) =>
      all().filter((each) => each.key === lesson.key),
    add: async (lesson) => {
      lessons.set(lesson.id.value, lesson);
    },
    save: async (lesson) => {
      lessons.set(lesson.id.value, lesson);
    },
  });

  return { lessons, all, repository };
};

const OTHER_PATTERN = PatternId.of('pattern_2');

// The same correction, learned independently on another line of the team.
const otherPattern = Pattern.ofCorrection({
  id: OTHER_PATTERN,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_2'),
  key: 'key_2',
  summary: 'Builds drain the build queue out of order',
  type: 'station',
  member: { ...memberAt('task_9'), stationId: StationId.of('station_ship') },
  surfaces: true,
});

const learning = (outcomes: SearchOutcome[]) => {
  const store = stored();
  let id = 0;
  const service = new LearnLessons(
    store.repository,
    partial<PatternRepository>({
      find: async (patternId) =>
        [pattern, otherPattern].find((each) => each.id.equals(patternId)) ??
        null,
    }),
    {
      ofSearch: async () => outcomes.shift() ?? null,
      ofPullRequest: async () => outcomes.shift() ?? null,
    },
    {
      generate: () => {
        id += 1;
        return `lesson_${id}`;
      },
    },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
  );

  return { service, store };
};

const byCandidate = (lessons: readonly Lesson[]) =>
  Object.fromEntries(
    lessons.map((each) => [
      each.change?.candidateId ?? 'pattern',
      {
        verdict: each.verdict,
        confidence: each.confidence,
        sources: each.evidence.map((evidence) => evidence.source),
        supersededBy: each.supersededBy?.value ?? null,
      },
    ]),
  );

describe('learning lessons from the outcomes of a pattern’s station search', () => {
  it('writes a lesson for each candidate of a settled search, at its station, keyed by the pattern’s failure mode and cue', async () => {
    const { service, store } = learning([outcome()]);

    await service.searchSettled('search_1');

    expect(byCandidate(store.all())).toEqual({
      cand_screen: {
        verdict: 'inconclusive',
        confidence: 'low',
        sources: ['screen'],
        supersededBy: null,
      },
      cand_pick: {
        verdict: 'helped',
        confidence: 'medium',
        sources: ['pick'],
        supersededBy: 'lesson_1',
      },
    });
    expect(store.all()[0]).toMatchObject({
      scope: 'line',
      kind: 'domain',
      failureMode: 'correction',
      component: 'prompt',
      cue: 'When runs show: Builds drain the queue out of order',
      stationId: STATION,
    });
  });

  it('adds the pull request, its before/after verdict and a recurrence to the picked change’s lesson, once each', async () => {
    const merged = outcome({
      pullRequest: {
        candidateId: 'cand_pick',
        ref: PR,
        state: 'merged',
        reason: null,
        at: NOW,
        revert: null,
        canaryRoute: null,
      },
    });
    const { service, store } = learning([outcome(), merged, merged]);

    await service.searchSettled('search_1');
    await service.pullRequestSettled('pr_1');
    await service.pullRequestSettled('pr_1');
    await service.changeJudged(
      new PatternChangeJudged(
        PATTERN,
        pattern.workspaceId,
        pattern.teamId,
        PR,
        {
          kind: 'worse',
          confidence: 'medium',
          before: { count: 2, runs: 40 },
          after: { count: 9, runs: 40 },
          pValue: 0.01,
          at: new Date(NOW.getTime() + 1),
        },
      ),
    );

    expect(byCandidate(store.all()).cand_pick).toEqual({
      verdict: 'hurt',
      confidence: 'medium',
      sources: ['pick', 'merge', 'before-after'],
      supersededBy: null,
    });
    expect(byCandidate(store.all()).cand_screen.supersededBy).toBe('lesson_2');

    // A reopen after a task's fix is about that fix, not the search's change.
    await service.reopened(PATTERN, TaskId.of('task_fix'), NOW);
    expect(byCandidate(store.all()).cand_pick.sources).toHaveLength(3);

    await service.reopened(PATTERN, null, new Date(NOW.getTime() + 2));

    expect(byCandidate(store.all()).cand_pick).toMatchObject({
      verdict: 'no-effect',
      sources: ['pick', 'merge', 'before-after', 'recurrence'],
    });
  });

  it('records a seed that does not reproduce the pattern on the pattern itself, and nothing for a search no pattern asked for', async () => {
    const { service, store } = learning([
      outcome({
        candidates: [],
        notReplayProvable: 'A replay cannot prove a fix for this pattern.',
      }),
      outcome({ patternIds: [PatternId.of('pattern_gone')] }),
    ]);

    await service.searchSettled('search_1');
    await service.searchSettled('search_2');

    expect(store.all()).toHaveLength(1);
    expect(store.all()[0]).toMatchObject({
      change: null,
      component: null,
      verdict: 'inconclusive',
      lesson:
        'Replay does not reproduce it, so a replay search cannot prove a fix; it needs a canary on live tasks or a task for the team.',
    });
  });

  it('records nothing after the pattern came back when no change of its search merged', async () => {
    const { service, store } = learning([outcome()]);

    await service.searchSettled('search_1');
    const before = byCandidate(store.all());
    await service.reopened(PATTERN, null, NOW);

    expect(byCandidate(store.all())).toEqual(before);
  });

  it('widens a line’s lesson to its team once another line of the team learned the same with medium confidence', async () => {
    const mergedOf = (patternId: PatternId, station: StationId) => {
      const settled = outcome({
        searchId: `search_${patternId.value}`,
        stationId: station,
        patternIds: [patternId],
        candidates: [{ change: changeOf('cand_pick'), stage: 'picked' }],
      });

      return [
        settled,
        {
          ...settled,
          pullRequest: {
            candidateId: 'cand_pick',
            ref: `${PR}-${patternId.value}`,
            state: 'merged' as const,
            reason: null,
            at: NOW,
            revert: null,
            canaryRoute: null,
          },
        },
      ];
    };
    const helped = (patternId: PatternId) =>
      new PatternChangeJudged(
        patternId,
        pattern.workspaceId,
        pattern.teamId,
        `${PR}-${patternId.value}`,
        {
          kind: 'helped',
          confidence: 'medium',
          before: { count: 9, runs: 40 },
          after: { count: 1, runs: 40 },
          pValue: 0.01,
          at: new Date(NOW.getTime() + 1),
        },
      );
    const { service, store } = learning([
      ...mergedOf(PATTERN, STATION),
      ...mergedOf(OTHER_PATTERN, StationId.of('station_ship')),
    ]);

    await service.searchSettled('search_1');
    await service.pullRequestSettled('pr_1');
    await service.changeJudged(helped(PATTERN));

    expect(store.all().map((each) => each.scope)).toEqual(['line']);

    await service.searchSettled('search_2');
    await service.pullRequestSettled('pr_2');
    await service.changeJudged(helped(OTHER_PATTERN));

    const [first, second] = store.all();

    expect(first.scope).toBe('line');
    expect(second).toMatchObject({
      scope: 'team',
      lineId: LineId.of('line_2'),
      widenings: [{ from: 'line', to: 'team', confirmedBy: [first.id] }],
    });
    expect(second.visible?.notes).toContain(
      'Widened from its line to its team: 2 lines learned the same independently.',
    );
  });
});
