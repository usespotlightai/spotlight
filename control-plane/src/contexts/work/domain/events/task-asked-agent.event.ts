import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';

// A question that its agent gets before people do.
export class TaskAskedAgent implements DomainEvent {
  readonly kind = 'task.asked-agent';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly agent: AgentId,
    readonly ask: NotePosition,
    readonly at: Date,
  ) {}
}
