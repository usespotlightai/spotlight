import type { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import type { AssistSessionId } from '@assist/domain/value-objects/assist-session-id.vo';
import type { AssistSessionKey } from '@assist/domain/value-objects/assist-session-key.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** The run of the session reported what it cost. */
export class AssistSessionSpent implements DomainEvent {
  readonly kind = 'assist.session-spent';

  constructor(
    readonly sessionId: AssistSessionId,
    readonly workspaceId: WorkspaceId,
    readonly purpose: AssistPurpose,
    readonly key: AssistSessionKey,
    readonly amount: number,
    readonly currency: string,
  ) {}
}
