import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';

// A person answered a question of a task that an agent follows or stopped its run, or corrected the answer of an agent.
export class TaskToldAgent implements DomainEvent {
  readonly kind = 'task.told-agent';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly agent: AgentId,
    readonly what: 'answered' | 'corrected' | 'stopped',
    readonly note: NotePosition,
    readonly at: Date,
  ) {}
}
