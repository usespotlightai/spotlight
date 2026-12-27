import type {
  Happening,
  HappeningsPort,
} from '@agents/application/ports/happenings.port';
import type { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';

/** Wakes the agents whose routines wait for what happened. A stopped agent misses it. */
export class OutsideHappenings implements HappeningsPort {
  constructor(
    private readonly routines: RoutineRepository,
    private readonly requests: RequestWakeUps,
  ) {}

  async arrived(happening: Happening): Promise<void> {
    if (happening.causedByTask) {
      return;
    }

    const waiting = await this.routines.waitingFor(
      happening.event,
      happening.teamIds,
    );

    for (const routine of waiting) {
      if (
        routine.agent.workspaceId.equals(happening.workspaceId) &&
        routine.schedule.matches(happening.event, happening.facts)
      ) {
        await this.requests.request(
          routine.agent.id,
          routine.place,
          routine.causeFor(happening, happening.key),
        );
      }
    }
  }
}
