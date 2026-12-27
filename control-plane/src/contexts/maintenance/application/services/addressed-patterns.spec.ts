import type { WorkPort } from '@maintenance/application/ports/work.port';
import { addressedOfEach } from '@maintenance/application/services/addressed-patterns';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type {
  MergedPullRequest,
  MergedTask,
} from '@maintenance/domain/services/addressed-corrections';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const START = new Date('2026-12-01T00:00:00.000Z');

const at = (hours: number): Date =>
  new Date(START.getTime() + hours * 60 * 60 * 1000);

const watched = (id: string, task: string): Pattern =>
  Pattern.ofCorrection({
    id: PatternId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    key: `key-${id}`,
    summary: `Summary of ${id}`,
    type: 'codebase',
    member: {
      correctionId: CorrectionId.of(`corr_${id}`),
      taskId: TaskId.of(task),
      stationId: StationId.of('station_build'),
      at: at(1),
      by: 'person' as const,
      revert: false,
    },
    surfaces: false,
  });

describe('whether merges possibly addressed the patterns of a list', () => {
  it('reads the merges of all corrected tasks at once, and the tasks merged since only after a fix', async () => {
    const merged: MergedPullRequest[] = [
      {
        taskId: TaskId.of('task_fixed'),
        url: 'https://github.com/acme/api/pull/1',
        mergedAt: at(2),
      },
    ];
    const since: MergedTask[] = ['a', 'b', 'c'].map((each, index) => ({
      taskId: TaskId.of(`task_${each}`),
      mergedAt: at(3 + index),
    }));
    const mergedPullRequests = vi.fn(async () => merged);
    const tasksMergedAt = vi.fn(async () => since);
    const work = partial<WorkPort>({ mergedPullRequests, tasksMergedAt });

    const addressed = await addressedOfEach(work, [
      watched('pattern_fixed', 'task_fixed'),
      watched('pattern_open', 'task_open'),
    ]);

    expect(mergedPullRequests).toHaveBeenCalledOnce();
    expect(tasksMergedAt).toHaveBeenCalledOnce();
    expect(tasksMergedAt).toHaveBeenCalledWith(
      [StationId.of('station_build')],
      at(2),
    );
    expect(addressed.get('pattern_fixed')).toEqual({
      corrections: 1,
      pullRequest: 'https://github.com/acme/api/pull/1',
      tasksSince: 3,
    });
    expect(addressed.get('pattern_open')).toBeNull();
  });

  it('reads nothing for a list with no pattern a merge can address', async () => {
    const mergedPullRequests = vi.fn(async () => []);

    expect(
      await addressedOfEach(partial<WorkPort>({ mergedPullRequests }), []),
    ).toEqual(new Map());
    expect(mergedPullRequests).not.toHaveBeenCalled();
  });
});
