import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class SandboxPortsChanged implements DomainEvent {
  readonly kind = 'sandbox.ports-changed';

  constructor(
    readonly sandboxId: SandboxId,
    readonly workspaceId: WorkspaceId,
  ) {}
}
