import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { RoutinePlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** It stopped itself, because its turns failed one after the other. */
export class RoutinePaused implements DomainEvent {
  readonly kind = 'routine.paused';

  constructor(
    readonly routineId: RoutineId,
    readonly agent: WokenAgent,
    readonly place: RoutinePlace,
    readonly title: string,
    readonly at: Date,
  ) {}
}
