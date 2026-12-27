import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class SlackConnected implements DomainEvent {
  readonly kind = 'slack.connected';

  constructor(readonly workspaceId: WorkspaceId) {}
}
