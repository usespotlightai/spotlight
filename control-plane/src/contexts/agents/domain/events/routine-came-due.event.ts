import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { RoutinePlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** It is time to wake the agent for it. */
export class RoutineCameDue implements DomainEvent {
  readonly kind = 'routine.came-due';

  constructor(
    readonly routineId: RoutineId,
    readonly agent: WokenAgent,
    readonly place: RoutinePlace,
    readonly title: string,
    readonly cause: WakeUpCause,
    readonly at: Date,
  ) {}
}
