import type { SuspendedMembersPort } from '@identity/application/ports/suspended-members.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineResuming } from '@work/application/services/line-resuming.service';
import { ReleaseSuspendedHolds } from '@work/application/services/release-suspended-holds.service';
import {
  LINE,
  stationAt,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const LEON = UserId.of('user_leon');
const HOLDS = ['task_1', 'task_2'].map((id) => ({
  workspaceId: WORKSPACE,
  taskId: TaskId.of(id),
  userId: LEON,
}));

const taskNamed = (id: TaskId) =>
  partial<Task>({ id, stationId: stationAt('implementation').id });

const releasing = (over: {
  readonly save?: (task: Task) => Promise<void>;
  readonly suspendedAmong?: SuspendedMembersPort['suspendedAmong'];
}) => {
  const save = vi.fn(over.save ?? (async () => {}));
  const open = vi.fn(async () => HOLDS);
  const service = new ReleaseSuspendedHolds(
    { open },
    partial<SuspendedMembersPort>({
      suspendedAmong: over.suspendedAmong ?? (async (members) => members),
    }),
    { find: async (id) => taskNamed(id), save },
    { findByStation: async () => LINE },
    partial<Pick<LineResuming, 'released'>>({
      released: async (task) => taskNamed(task.id),
    }),
    { inTransaction: (work) => work() },
  );

  return { service, save, open };
};

describe('ReleaseSuspendedHolds', () => {
  it('asks only for the holds of the person that the event is about', async () => {
    const { service, open } = releasing({});

    await service.of({ workspaceId: WORKSPACE, userId: LEON });

    expect(open).toHaveBeenCalledWith({ workspaceId: WORKSPACE, userId: LEON });
  });

  it('releases the other tasks when one fails, and then fails, so that it is tried again', async () => {
    const { service, save } = releasing({
      save: async (task) => {
        if (task.id.value === 'task_1') {
          throw new TaskVersionConflictError(task.id.value);
        }
      },
    });

    await expect(service.everywhere()).rejects.toThrow(
      /^Could not release tasks that suspended members hold from a chat: task_1$/,
    );
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('leaves the later tasks of a person who is taken back while it releases the first', async () => {
    let suspended = true;
    const { service, save } = releasing({
      save: async () => {
        suspended = false;
      },
      suspendedAmong: async (members) => (suspended ? members : []),
    });

    await service.everywhere();

    expect(save.mock.calls.map(([task]) => task.id.value)).toEqual(['task_1']);
  });
});
