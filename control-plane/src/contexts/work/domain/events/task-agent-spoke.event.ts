import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';

// A named agent said something on the task, to the line or to people.
export class TaskAgentSpoke implements DomainEvent {
  readonly kind = 'task.agent-spoke';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly said: NotePosition,
    readonly at: Date,
  ) {}
}
