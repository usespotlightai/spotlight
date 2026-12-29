import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { RoutinePlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** One that the agent made for itself found nothing for many turns in a row. */
export class RoutineIdle implements DomainEvent {
  readonly kind = 'routine.idle';

  constructor(
    readonly routineId: RoutineId,
    readonly agent: WokenAgent,
    readonly place: RoutinePlace,
    readonly title: string,
    readonly at: Date,
  ) {}
}
