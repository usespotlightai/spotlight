import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';

// An agent that had this question before people no longer has it, whatever the reason: it has its answer, people have it, or another agent does.
export class TaskQuestionOverForAgent implements DomainEvent {
  readonly kind = 'task.question-over-for-agent';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly agent: AgentId,
    readonly ask: NotePosition,
  ) {}
}
