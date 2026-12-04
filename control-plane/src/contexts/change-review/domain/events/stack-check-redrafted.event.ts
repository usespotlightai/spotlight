import type { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class StackCheckRedrafted implements DomainEvent {
  readonly kind = 'stack-check.redrafted';

  constructor(
    readonly checkId: StackCheckId,
    readonly workspaceId: WorkspaceId,
  ) {}
}
