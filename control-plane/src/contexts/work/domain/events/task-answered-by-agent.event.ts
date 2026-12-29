import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// An agent of the team answered the question that the task asked at that time.
export class TaskAnsweredByAgent implements DomainEvent {
  readonly kind = 'task.answered-by-agent';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly agent: AgentId,
    readonly askedAt: Date,
    readonly at: Date,
  ) {}
}
