import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** It is its turn: the agent has no other wake-up in flight. */
export class WakeUpAdmitted implements DomainEvent {
  readonly kind = 'wake-up.admitted';

  constructor(
    readonly wakeUpId: WakeUpId,
    readonly agent: WokenAgent,
    readonly place: WakeUpPlace,
    readonly causes: readonly WakeUpCause[],
    readonly at: Date,
  ) {}
}
