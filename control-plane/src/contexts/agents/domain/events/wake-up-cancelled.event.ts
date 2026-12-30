import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { WakeUpCancellation } from '@agents/domain/value-objects/wake-up-state';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** Its agent is gone, or the conversation it belongs to, or the only question it was for is closed, or it took too long to answer. */
export class WakeUpCancelled implements DomainEvent {
  readonly kind = 'wake-up.cancelled';

  constructor(
    readonly wakeUpId: WakeUpId,
    readonly agent: WokenAgent,
    readonly place: WakeUpPlace,
    readonly causes: readonly WakeUpCause[],
    readonly because: WakeUpCancellation,
    readonly at: Date,
  ) {}
}
