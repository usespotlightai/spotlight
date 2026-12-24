import type { SandboxRetirementPort } from '@runners/application/ports/sandbox-retirement.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { RetireTaskSandbox } from '@work/application/events/handlers/retire-task-sandbox.handler';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { TaskFinished } from '@work/domain/events/task-finished.event';
import { TaskReopened } from '@work/domain/events/task-reopened.event';
import { TaskStartedOver } from '@work/domain/events/task-started-over.event';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { describe, expect, it, vi } from 'vitest';

const TASK = TaskId.of('task_1');

const WORKSPACE = WorkspaceId.of('ws_1');

const STATION = StationId.of('station_done');

const KEY = WorkRequesters.taskWorkingCopyKey(TASK);

const finished = new TaskFinished(
  TASK,
  WORKSPACE,
  STATION,
  new Date('2026-11-18T10:00:00.000Z'),
);

const reopened = new TaskReopened(TASK, WORKSPACE);

const retiring = (
  input: { task?: { keepsNoLiveWorkingCopy: boolean } | null } = {},
) => {
  const task =
    input.task === null
      ? null
      : partial<Task>({
          keepsNoLiveWorkingCopy: input.task?.keepsNoLiveWorkingCopy ?? false,
        });
  const tasks = partial<TaskRepository>({
    findUnchanging: vi.fn(async () => task),
  });
  const sandboxes: SandboxRetirementPort = {
    retire: vi.fn(async () => {}),
    keepOpen: vi.fn(async () => {}),
    replace: vi.fn(async () => {}),
  };

  return { handler: new RetireTaskSandbox(tasks, sandboxes), sandboxes };
};

describe('RetireTaskSandbox', () => {
  it.each([finished, reopened])(
    'retires the sandbox of a task that is finished now, also one that waits at the end of its line for a merge, after $kind',
    async (event) => {
      const { handler, sandboxes } = retiring({
        task: { keepsNoLiveWorkingCopy: true },
      });

      await handler.onFinishedOrReopened(event);

      expect(sandboxes.retire).toHaveBeenCalledWith(WORKSPACE.value, KEY);
      expect(sandboxes.keepOpen).not.toHaveBeenCalled();
    },
  );

  it.each([finished, reopened])(
    'keeps the sandbox of a task that is not finished now open, after $kind',
    async (event) => {
      const { handler, sandboxes } = retiring({
        task: { keepsNoLiveWorkingCopy: false },
      });

      await handler.onFinishedOrReopened(event);

      expect(sandboxes.keepOpen).toHaveBeenCalledWith(WORKSPACE.value, KEY);
      expect(sandboxes.retire).not.toHaveBeenCalled();
    },
  );

  it('retires the sandbox of a finished task that is gone, and of a deleted task', async () => {
    const gone = retiring({ task: null });

    await gone.handler.onFinishedOrReopened(finished);
    await gone.handler.onDeleted(new TaskDeleted(TASK, WORKSPACE));
    await gone.handler.onFinishedOrReopened(reopened);

    expect(gone.sandboxes.retire).toHaveBeenNthCalledWith(
      1,
      WORKSPACE.value,
      KEY,
    );
    expect(gone.sandboxes.retire).toHaveBeenNthCalledWith(
      2,
      WORKSPACE.value,
      KEY,
    );
    expect(gone.sandboxes.retire).toHaveBeenCalledTimes(3);
    expect(gone.sandboxes.keepOpen).not.toHaveBeenCalled();
  });

  it('replaces the sandbox of a task started over at once, so its fresh run opens one in the line’s current image', async () => {
    const { handler, sandboxes } = retiring();

    await handler.onStartedOver(new TaskStartedOver(TASK, WORKSPACE));

    expect(sandboxes.replace).toHaveBeenCalledWith(WORKSPACE.value, KEY);
    expect(sandboxes.retire).not.toHaveBeenCalled();
  });
});
