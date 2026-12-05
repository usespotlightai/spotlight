import type { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class KeptServersChanged implements DomainEvent {
  readonly kind = 'sandbox.kept-servers-changed';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly key: SandboxKey,
  ) {}
}
