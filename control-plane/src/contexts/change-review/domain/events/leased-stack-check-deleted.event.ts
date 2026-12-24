import type { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export class LeasedStackCheckDeleted implements DomainEvent {
  readonly kind = 'stack-check.leased-check-deleted';

  constructor(
    readonly checkId: StackCheckId,
    // The runner whose lease ended. Absent on an event recorded before it was kept.
    readonly runner?: RunnerId | null,
  ) {}
}
