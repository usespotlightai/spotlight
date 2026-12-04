import type { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PushDiffRecorded implements DomainEvent {
  readonly kind = 'push-diff.recorded';

  constructor(
    readonly diffId: PushDiffId,
    readonly workspaceId: WorkspaceId,
  ) {}
}
