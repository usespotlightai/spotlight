import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { RoutinePlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** It is new, or its definition or state changed. */
export class RoutineChanged implements DomainEvent {
  readonly kind = 'routine.changed';

  constructor(
    readonly routineId: RoutineId,
    readonly agent: WokenAgent,
    readonly place: RoutinePlace,
    readonly title: string,
    readonly at: Date,
  ) {}
}
