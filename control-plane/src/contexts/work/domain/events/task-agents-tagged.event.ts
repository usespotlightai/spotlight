import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';
import type { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

export class TaskAgentsTagged implements DomainEvent {
  readonly kind = 'task.agents-tagged';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly agents: readonly SpeakingAgent[],
    readonly note: NotePosition,
    readonly at: Date,
  ) {}
}
