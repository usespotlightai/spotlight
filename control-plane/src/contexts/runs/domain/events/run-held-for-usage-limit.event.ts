import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// An attempt ended because the harness account hit its usage limit. The run waits on the queue for the reset, so the runner, the sandbox and the attempt's grants are free again, as when a turn ends.
export class RunHeldForUsageLimit implements DomainEvent {
  readonly kind = 'run.held-for-usage-limit';

  constructor(
    readonly runId: RunId,
    readonly workspaceId: WorkspaceId,
    readonly runner: RunnerId,
    readonly at: Date,
    readonly attempt: RunAttempt,
    readonly resetsAt: Date,
  ) {}
}
