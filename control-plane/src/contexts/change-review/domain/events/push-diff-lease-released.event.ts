import type { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export class PushDiffLeaseReleased implements DomainEvent {
  readonly kind = 'push-diff.lease-released';

  constructor(
    readonly diffId: PushDiffId,
    // The runner whose lease ended. Absent on an event recorded before it was kept.
    readonly runner?: RunnerId | null,
  ) {}
}
