import type { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class StackCheckUnclaimed implements DomainEvent {
  readonly kind = 'stack-check.unclaimed';

  constructor(
    readonly checkId: StackCheckId,
    readonly workspaceId: WorkspaceId,
  ) {}
}
