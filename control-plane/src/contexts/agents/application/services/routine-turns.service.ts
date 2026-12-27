import type { PeoplePort } from '@agents/application/ports/people.port';
import type { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import type { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import type { Routine } from '@agents/domain/aggregates/routine.aggregate';
import type { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import { RoutineVersionConflictError } from '@agents/domain/exceptions/routine-version-conflict.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import type { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpResult } from '@agents/domain/value-objects/wake-up-state';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';

const AT_ONCE = 50;

/** Takes the turns of routines that are due, and counts how each one went. */
export class RoutineTurns implements PendingJobsPort {
  readonly name = 'Routines of agents';

  constructor(
    private readonly agents: AgentRepository,
    private readonly people: PeoplePort,
    private readonly ceiling: AgentCeiling,
    private readonly routines: RoutineRepository,
    private readonly requests: RequestWakeUps,
    private readonly calendar: RoutineCalendar,
    private readonly clock: ClockPort,
  ) {}

  async processDue(): Promise<void> {
    for (const routine of await this.routines.dueAt(
      this.clock.now(),
      AT_ONCE,
    )) {
      await this.take(routine);
    }
  }

  async wake(due: RoutineCameDue): Promise<void> {
    const answer = await this.requests.request(
      due.agent.id,
      due.place,
      due.cause,
    );

    if (answer === 'refused') {
      await this.changed(due.routineId, (routine) =>
        routine.loseTurn(this.clock.now()),
      );
    }
  }

  async count(
    wakeUp: WakeUpId,
    causes: readonly WakeUpCause[],
    result: WakeUpResult,
  ): Promise<void> {
    for (const { routine: id } of causes) {
      if (id) {
        await this.changed(id, (routine) =>
          routine.countTurn(wakeUp, result, this.clock.now()),
        );
      }
    }
  }

  async lose(causes: readonly WakeUpCause[]): Promise<void> {
    for (const { routine: id } of causes) {
      if (id) {
        await this.changed(id, (routine) => routine.loseTurn(this.clock.now()));
      }
    }
  }

  private async take(routine: Routine): Promise<void> {
    const taken = routine.takeTurn(
      await this.mayWake(routine),
      this.clock.now(),
      this.calendar,
    );

    try {
      await this.routines.save(taken);
    } catch (error) {
      // Another replica took the turn, or somebody changed the routine.
      if (!(error instanceof RoutineVersionConflictError)) {
        throw error;
      }
    }
  }

  // What was planned in a private chat rests while its person has no access to the team.
  private async mayWake({ agent: { id }, place }: Routine): Promise<boolean> {
    const agent = await this.agents.withId(id);

    if (!agent || (await this.ceiling.stopping(agent)) !== null) {
      return false;
    }

    return (
      !place.person ||
      ((
        await this.people.standingOn(
          agent.teamId,
          PersonPrincipal.of(place.person),
        )
      )?.actsOnTeam ??
        false)
    );
  }

  private async changed(
    id: RoutineId,
    change: (routine: Routine) => Routine,
  ): Promise<void> {
    const routine = await this.routines.withId(id);
    const changed = routine && change(routine);

    if (changed && changed !== routine) {
      await this.routines.save(changed);
    }
  }
}
