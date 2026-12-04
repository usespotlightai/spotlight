import type { NetworkCallId } from '@runs/domain/value-objects/network-call-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class NetworkCallQueued implements DomainEvent {
  readonly kind = 'network-call.queued';

  constructor(
    readonly callId: NetworkCallId,
    readonly workspaceId: WorkspaceId,
  ) {}
}
