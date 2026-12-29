import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { RoutinePlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

/** Somebody cancelled it, or Terraform no longer declares it. */
export class RoutineCancelled implements DomainEvent {
  readonly kind = 'routine.cancelled';

  constructor(
    readonly routineId: RoutineId,
    readonly agent: WokenAgent,
    readonly place: RoutinePlace,
    readonly title: string,
    readonly by: RoutineAuthor,
    readonly at: Date,
  ) {}
}
