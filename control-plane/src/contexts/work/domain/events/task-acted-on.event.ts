import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ActionKind } from '@work/domain/value-objects/action-kind';
import type { CalledTool } from '@work/domain/value-objects/called-tool.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';

export class TaskActedOn implements DomainEvent {
  readonly kind = 'task.acted-on';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly stationId: StationId,
    readonly action: ActionKind,
    readonly by: UserId,
    readonly after: RunId | null,
    readonly at: Date,
    readonly tool: CalledTool | null = null,
    // The note the action wrote: the person's words, or the move with the reason they gave.
    readonly notePosition: NotePosition | null = null,
    // When the task asked the question that an agent still had when this person acted. Null when no agent had one.
    readonly tookQuestionOf: Date | null = null,
  ) {}
}
