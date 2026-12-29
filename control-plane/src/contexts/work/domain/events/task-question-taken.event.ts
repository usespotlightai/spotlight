import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A person ended the question that the task asked at that time, while an agent still had it: they answered or resolved it, or moved the task on.
export class TaskQuestionTaken implements DomainEvent {
  readonly kind = 'task.question-taken';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly askedAt: Date,
    readonly at: Date,
  ) {}
}
