import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export class TaskDeleted implements DomainEvent {
  readonly kind = 'task.deleted';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly title: TaskTitle | null = null,
    readonly stationId: StationId | null = null,
    // Whether it stood at Completed: a task that waited for it then starts, also when this is heard before its completion.
    readonly completed: boolean = false,
  ) {}
}
