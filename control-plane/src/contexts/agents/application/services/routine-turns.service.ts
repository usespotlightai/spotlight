import type { PeoplePort } from '@agents/application/ports/people.port';
import type { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import type { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { Routine } from '@agents/domain/aggregates/routine.aggregate';
import type { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import type { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import type { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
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
    // The news came before, found the agent stopped, and comes again: the follow-up has its turn back, or was cancelled.
    if (due.cause.kind === 'follow-up') {
      const followUp = await this.routines.withId(due.routineId);

      if (!followUp?.endedWith(due.cause)) {
        return;
      }
    }

    const answer = await this.requests.request(
      due.agent.id,
      due.place,
      due.cause,
    );

    if (answer === 'refused') {
      await this.changed(due.routineId, (routine) =>
        routine.loseTurn(due.cause, this.clock.now()),
      );
    }
  }

  async count(
    wakeUp: WakeUpId,
    causes: readonly WakeUpCause[],
    result: WakeUpResult,
  ): Promise<void> {
    await this.changedBy(causes, (routine, _, now) =>
      routine.countTurn(wakeUp, result, now),
    );
  }

  /** The wake-up closed before a run began. */
  async lose(causes: readonly WakeUpCause[]): Promise<void> {
    await this.changedBy(causes, (routine, cause, now) =>
      routine.loseTurn(cause, now),
    );
  }

  async lapse({ wakeUpId, causes, began }: WakeUpLapsed): Promise<void> {
    await this.changedBy(causes, (routine, cause, now) => {
      const counted = routine.countTurn(wakeUpId, 'failed', now);

      return began ? counted : counted.loseTurn(cause, now);
    });
  }

  async loseConversation({ wakeUpId, causes }: WakeUpCancelled): Promise<void> {
    await this.changedBy(causes, (routine, cause, now) =>
      routine.loseConversation(cause, wakeUpId, now),
    );
  }

  private async take(routine: Routine): Promise<void> {
    const agent = await this.agents.withId(routine.agent.id);
    const taken = agent
      ? routine.takeTurn(
          await this.mayWake(agent, routine),
          this.clock.now(),
          this.calendar,
        )
      : routine.delete();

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
  private async mayWake(agent: Agent, { place }: Routine): Promise<boolean> {
    if ((await this.ceiling.stopping(agent)) !== null) {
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

  private async changedBy(
    causes: readonly WakeUpCause[],
    change: (routine: Routine, cause: WakeUpCause, now: Date) => Routine,
  ): Promise<void> {
    for (const cause of causes) {
      if (cause.routine) {
        await this.changed(cause.routine, (routine) =>
          change(routine, cause, this.clock.now()),
        );
      }
    }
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
