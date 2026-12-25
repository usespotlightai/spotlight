import type { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

// The lease of a runner ran out, and another runner claimed the check.
export class StackCheckLeaseReleased implements DomainEvent {
  readonly kind = 'stack-check.lease-released';

  constructor(
    readonly checkId: StackCheckId,
    readonly runner: RunnerId,
  ) {}
}
