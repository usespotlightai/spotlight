import type { CorrectionsWithoutRunPort } from '@maintenance/application/ports/corrections-without-run.port';
import { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aFiledPattern } from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import type { LessonRepository } from '@maintenance/domain/repositories/lesson.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { RepositoryRefusalsRepository } from '@maintenance/domain/repositories/repository-refusals.repository';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-16T10:00:00.000Z');

const LINE = LineId.of('line_1');

const pattern = Pattern.ofCorrection({
  id: PatternId.of('pattern_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LINE,
  key: 'missing-null-check',
  summary: 'Agents forget the null check on optional settings.',
  type: 'codebase',
  member: {
    correctionId: CorrectionId.of('corr_1'),
    taskId: TaskId.of('task_1'),
    stationId: StationId.of('station_build'),
    at: NOW,
    by: 'person',
    revert: false,
  },
  surfaces: true,
});

describe('erasing the maintenance of a deleted line', () => {
  it('withdraws its patterns as read under their lock, so a pattern saved meanwhile does not fail the erasure', async () => {
    const locked: string[] = [];
    const saved: Pattern[] = [];
    const erase = new EraseMaintenance(
      partial<CorrectionRepository>({ ofLine: async () => [] }),
      partial<CorrectionsWithoutRunPort>({ remove: async () => {} }),
      partial<PatternRepository>({
        ofLineLocked: async (lineId) => {
          locked.push(lineId.value);
          return [pattern];
        },
        save: async (each) => {
          saved.push(each);
        },
      }),
      partial<TaskGroupingRepository>({ ofLine: async () => [] }),
      partial<GroupingSpendRepository>({}),
      partial<RepositoryRefusalsRepository>({}),
      partial<RunDigestRepository>({}),
      partial<LessonRepository>({}),
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (work) => work() },
    );

    await erase.lineDeleted(LINE);

    expect(locked).toEqual([LINE.value]);
    expect(saved).toEqual([pattern.withdrawn(NOW)]);
  });
});

describe('erasing the maintenance of a deleted task', () => {
  it.each([
    {
      keeps: 'whose dismissal kept the task, so no late merge there fixes it',
      dismissed: aFiledPattern('pattern_closed', NOW).followed(
        [{ merged: false, closed: true }],
        NOW,
      ),
      state: 'dismissed',
    },
    {
      keeps: 'that came back after the fix of the task',
      dismissed: aFiledPattern('pattern_closed', NOW)
        .followed([{ merged: true, closed: true }], NOW)
        .joined(
          {
            correctionId: CorrectionId.of('corr_broke'),
            taskId: TaskId.of('task_9'),
            stationId: StationId.of('station_build'),
            at: new Date(NOW.getTime() + 1),
            by: 'person',
            revert: false,
          },
          true,
        ),
      state: 'surfaced',
    },
  ])('lets a pattern go $keeps', async ({ dismissed, state }) => {
    const locked: string[] = [];
    const saved: Pattern[] = [];
    const erase = new EraseMaintenance(
      partial<CorrectionRepository>({ ofTask: async () => [] }),
      partial<CorrectionsWithoutRunPort>({ remove: async () => {} }),
      partial<PatternRepository>({
        allFixedIn: async () => [],
        cameBackAfter: async (taskId) =>
          dismissed.cameBackAfter?.equals(taskId) ? [dismissed] : [],
        allClosedIn: async (taskId) =>
          dismissed.closedTask?.equals(taskId) ? [dismissed] : [],
        withTask: async () => [],
        lock: async (ids) => {
          locked.push(...ids.map((each) => each.value));
        },
        save: async (each) => {
          saved.push(each);
        },
      }),
      partial<TaskGroupingRepository>({ ofTaskLocked: async () => null }),
      partial<GroupingSpendRepository>({}),
      partial<RepositoryRefusalsRepository>({}),
      partial<RunDigestRepository>({ ofTask: async () => [] }),
      partial<LessonRepository>({}),
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (work) => work() },
    );

    await erase.taskDeleted(TaskId.of('fix_pattern_closed'));

    expect(locked).toEqual([dismissed.id.value]);
    expect(
      saved.map((each) => [each.state, each.closedTask, each.cameBackAfter]),
    ).toEqual([[state, null, null]]);
  });
});
