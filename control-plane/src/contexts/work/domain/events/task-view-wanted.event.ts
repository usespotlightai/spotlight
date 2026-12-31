import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';

// A request that people decide on. Its agent adds what it thinks of it, and nobody waits for that.
export class TaskViewWanted implements DomainEvent {
  readonly kind = 'task.view-wanted';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly agent: AgentId,
    readonly ask: NotePosition,
    readonly at: Date,
  ) {}
}
