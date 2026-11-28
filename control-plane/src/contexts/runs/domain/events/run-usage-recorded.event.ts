import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import type { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import type { RunUsage } from '@runs/domain/value-objects/run-usage.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class RunUsageRecorded implements DomainEvent {
  readonly kind = 'run.usage-recorded';

  constructor(
    readonly runId: RunId,
    readonly workspaceId: WorkspaceId,
    readonly requester: RunRequester,
    readonly listed: boolean,
    readonly attempt: RunAttempt,
    readonly usage: RunUsage,
  ) {}
}
