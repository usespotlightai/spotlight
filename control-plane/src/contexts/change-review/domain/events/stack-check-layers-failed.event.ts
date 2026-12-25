import type { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export class StackCheckLayersFailed implements DomainEvent {
  readonly kind = 'stack-check.layers-failed';

  constructor(
    readonly checkId: StackCheckId,
    readonly runId: RunId | null,
    // The runner whose lease ended. Absent on an event recorded before it was kept.
    readonly runner?: RunnerId | null,
  ) {}
}
