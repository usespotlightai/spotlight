import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import type { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class RunCancelled implements DomainEvent {
  readonly kind = 'run.cancelled';

  constructor(
    readonly runId: RunId,
    readonly workspaceId: WorkspaceId,
    readonly requester: RunRequester,
    readonly attempt: RunAttempt,
    readonly asked: boolean,
    readonly started: boolean,
    readonly endedAt: Date,
    // The failure in its own work its last attempt ended with, when it waited on the queue to try again: never an outside stop.
    readonly endedInItsWork: 'timed-out' | null = null,
  ) {}
}
