import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';

export class TaskAnswered implements DomainEvent {
  readonly kind = 'task.answered';

  constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly currentRunId: RunId,
    readonly awaitedTurn: AwaitedTurn | null,
    // The calls of the run that started before it, and whose outcome Spotlight did not learn, are cleared. Null clears none; an event recorded before R11-P2-96 has no value, which clears none too.
    readonly unknownOutcomeCutoff: Date | null,
  ) {}
}
