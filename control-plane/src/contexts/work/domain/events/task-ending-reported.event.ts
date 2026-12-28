import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { TaskEnding } from '@work/domain/value-objects/task-ending.vo';

export class TaskEndingReported implements DomainEvent {
  readonly kind = 'task.ending-reported';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly chatId: ChatId,
    readonly ending: TaskEnding,
    readonly at: Date,
  ) {}
}
