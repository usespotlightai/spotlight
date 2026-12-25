import type { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import type { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class StackChecked implements DomainEvent {
  readonly kind = 'stack-check.checked';

  constructor(
    readonly checkId: StackCheckId,
    readonly runId: RunId | null,
    readonly taskId: TaskId | null,
    readonly workspaceId: WorkspaceId,
    readonly passed: boolean | null,
    readonly trial: boolean,
    readonly stack: RepositoryStack,
    readonly at: Date,
    // The runner whose lease ended; null where nobody had one, and then every runner of the work ends, since none can still be at it. Absent on an event recorded before it was kept.
    readonly runner?: RunnerId | null,
  ) {}
}
