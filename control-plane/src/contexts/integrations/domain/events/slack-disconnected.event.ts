import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class SlackDisconnected implements DomainEvent {
  readonly kind = 'slack.disconnected';

  constructor(readonly workspaceId: WorkspaceId) {}
}
