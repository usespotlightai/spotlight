import {
  Pattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  ADDRESSED_AFTER_TASKS,
  addressedCorrectionsOf,
  type MergedPullRequest,
} from '@maintenance/domain/services/addressed-corrections';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const HOUR_MS = 60 * 60 * 1000;

const START = new Date('2026-12-01T00:00:00.000Z');

const at = (hours: number): Date => new Date(START.getTime() + hours * HOUR_MS);

let made = 0;

const correction = (task: string, hours: number): PatternMember => {
  made += 1;

  return {
    correctionId: CorrectionId.of(`corr_${made}`),
    taskId: TaskId.of(task),
    stationId: StationId.of('station_build'),
    at: at(hours),
    by: 'person' as const,
    revert: false,
  };
};

const merged = (task: string, number: number, hours: number) =>
  ({
    taskId: TaskId.of(task),
    url: `https://github.com/acme/api/pull/${number}`,
    mergedAt: at(hours),
  }) satisfies MergedPullRequest;

const watched = (first: PatternMember, ...more: PatternMember[]): Pattern =>
  more.reduce(
    (pattern, each) => pattern.joined(each, false),
    Pattern.ofCorrection({
      id: PatternId.of('pattern_slow_migrations'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key: 'slow-migration-tests-time-out-under-load',
      summary: 'Slow migration tests time out under load',
      type: 'codebase',
      member: first,
      surfaces: false,
    }),
  );

const FIX = merged('task_135', 135, 2);

const laterTasks = (count: number, fromHours = 3) =>
  Array.from({ length: count }, (_, index) =>
    merged(`task_later_${index}`, 200 + index, fromHours + index),
  );

describe('a pattern whose corrections were possibly addressed', () => {
  it(`is possibly addressed when its one task merged after the corrections and ${ADDRESSED_AFTER_TASKS} other tasks merged at its stations since`, () => {
    const pattern = watched(
      correction('task_135', 0),
      correction('task_135', 1),
    );

    expect(
      addressedCorrectionsOf(pattern, [FIX], laterTasks(ADDRESSED_AFTER_TASKS)),
    ).toEqual({
      corrections: 2,
      pullRequest: 'https://github.com/acme/api/pull/135',
      tasksSince: ADDRESSED_AFTER_TASKS,
    });
  });

  it(`is not addressed while fewer than ${ADDRESSED_AFTER_TASKS} other tasks merged since the fix`, () => {
    const pattern = watched(correction('task_135', 0));

    expect(
      addressedCorrectionsOf(
        pattern,
        [FIX],
        [...laterTasks(ADDRESSED_AFTER_TASKS - 1), FIX],
      ),
    ).toBeNull();
  });

  it('counts only tasks that merged after the fix, each once', () => {
    const pattern = watched(correction('task_135', 0));
    const before = laterTasks(2, 1);

    expect(
      addressedCorrectionsOf(
        pattern,
        [FIX],
        [
          ...before,
          merged('task_later_x', 300, 3),
          merged('task_later_x', 301, 4),
          merged('task_later_y', 302, 5),
        ],
      ),
    ).toBeNull();
  });

  it('is not addressed while its task has not merged after the last correction', () => {
    const pattern = watched(
      correction('task_135', 0),
      correction('task_135', 3),
    );
    const later = laterTasks(5);

    expect(addressedCorrectionsOf(pattern, [], later)).toBeNull();
    expect(addressedCorrectionsOf(pattern, [FIX], later)).toBeNull();
  });

  it('is never addressed when two tasks made the same mistake, however much merged since', () => {
    const pattern = watched(correction('task_1', 0), correction('task_2', 0));

    expect(
      addressedCorrectionsOf(
        pattern,
        [merged('task_1', 1, 1), merged('task_2', 2, 1)],
        laterTasks(10),
      ),
    ).toBeNull();
  });

  it('is addressed only while it still proposes filing', () => {
    const pattern = watched(correction('task_135', 0));
    const filed = pattern.filed(
      { kind: 'task', taskId: TaskId.of('task_fix') },
      at(1),
    );

    expect(
      addressedCorrectionsOf(pattern, [FIX], laterTasks(3)),
    ).not.toBeNull();
    expect(addressedCorrectionsOf(filed, [FIX], laterTasks(3))).toBeNull();
  });
});
