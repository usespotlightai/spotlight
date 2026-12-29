import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LeftBecause } from '@work/domain/value-objects/left-because';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';

// Its agent did not answer, so the question waits for people now.
export class TaskAskLeftToPeople implements DomainEvent {
  readonly kind = 'task.ask-left-to-people';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly agent: AgentId,
    readonly ask: NotePosition,
    readonly at: Date,
    readonly askedAt: Date,
    // Null when nobody knows.
    readonly because: LeftBecause | null,
  ) {}
}
