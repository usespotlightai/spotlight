import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A person put right what an agent answered to the question that the task asked at that time.
export class TaskAgentAnswerCorrected implements DomainEvent {
  readonly kind = 'task.agent-answer-corrected';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly agent: AgentId,
    readonly askedAt: Date,
    readonly at: Date,
  ) {}
}
