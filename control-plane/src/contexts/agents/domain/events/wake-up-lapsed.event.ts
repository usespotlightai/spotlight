import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** It was admitted, but no run started, or its run went without a word. */
export class WakeUpLapsed implements DomainEvent {
  readonly kind = 'wake-up.lapsed';

  constructor(
    readonly wakeUpId: WakeUpId,
    readonly agent: WokenAgent,
    readonly place: WakeUpPlace,
    readonly causes: readonly WakeUpCause[],
    readonly began: boolean,
    readonly at: Date,
  ) {}
}
