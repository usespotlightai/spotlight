import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import type { BriefingSection } from '@runs/domain/value-objects/run-briefing.vo';
import type { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class RunBriefed implements DomainEvent {
  readonly kind = 'run.briefed';

  constructor(
    readonly runId: RunId,
    readonly workspaceId: WorkspaceId,
    readonly requester: RunRequester,
    readonly attempt: RunAttempt,
    readonly at: Date,
    readonly added: readonly BriefingSection[],
    readonly removed: readonly string[],
  ) {}
}
