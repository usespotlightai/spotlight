import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { WakeUpRefusal } from '@agents/domain/value-objects/wake-up-state';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** It waited, and the agent stopped starting anything by itself before its turn came. */
export class WakeUpRefused implements DomainEvent {
  readonly kind = 'wake-up.refused';

  constructor(
    readonly wakeUpId: WakeUpId,
    readonly agent: WokenAgent,
    readonly place: WakeUpPlace,
    readonly causes: readonly WakeUpCause[],
    readonly because: WakeUpRefusal,
    readonly at: Date,
  ) {}
}
