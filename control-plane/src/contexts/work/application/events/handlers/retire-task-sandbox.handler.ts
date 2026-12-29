import type { SandboxRetirementPort } from '@runners/application/ports/sandbox-retirement.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { TaskDeleted } from '@work/domain/events/task-deleted.event';
import type { TaskFinished } from '@work/domain/events/task-finished.event';
import type { TaskReopened } from '@work/domain/events/task-reopened.event';
import type { TaskStartedOver } from '@work/domain/events/task-started-over.event';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

export class RetireTaskSandbox {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly sandboxes: SandboxRetirementPort,
  ) {}

  // Goes by the task as it is now, so events that come late or in another order do no harm.
  async onFinishedOrReopened(
    event: TaskFinished | TaskReopened,
  ): Promise<void> {
    const task = await this.tasks.findUnchanging(event.taskId);

    if (!task || task.keepsNoLiveWorkingCopy) {
      await this.retire(event.workspaceId, event.taskId);
    } else {
      await this.sandboxes.keepOpen(
        event.workspaceId.value,
        WorkRequesters.taskWorkingCopyKey(event.taskId),
      );
    }
  }

  async onDeleted(event: TaskDeleted): Promise<void> {
    await this.retire(event.workspaceId, event.taskId);
  }

  // Runs in the transaction that saves the task, so the old sandbox can never take the fresh run, and a rollback keeps it. Its host tears it down only after the commit.
  async onStartedOver(event: TaskStartedOver): Promise<void> {
    await this.sandboxes.replace(
      event.workspaceId.value,
      WorkRequesters.taskWorkingCopyKey(event.taskId),
    );
  }

  private retire(workspaceId: WorkspaceId, taskId: TaskId): Promise<void> {
    return this.sandboxes.retire(
      workspaceId.value,
      WorkRequesters.taskWorkingCopyKey(taskId),
    );
  }
}
