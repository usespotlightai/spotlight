import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

/** Gives an agent the routines that Terraform declares on it, and takes away those it no longer declares. */
export class DeclaredRoutines {
  constructor(
    private readonly agents: AgentRepository,
    private readonly routines: RoutineRepository,
    private readonly calendar: RoutineCalendar,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  /** Reads the agent as it is now, so it can run again at any time. */
  async follow(agentId: AgentId): Promise<void> {
    const agent = await this.agents.withId(agentId);

    if (!agent) {
      return;
    }

    const declared = (await this.routines.ofAgent(agentId)).filter(
      (each) => each.isDeclared,
    );

    for (const routine of declared) {
      await this.carryOver(agent, routine);
    }

    for (const definition of agent.routines) {
      if (!declared.some((each) => each.key === definition.key)) {
        await this.routines.save(
          Routine.declare({
            id: RoutineId.of(this.ids.generate()),
            agent: {
              id: agent.id,
              workspaceId: agent.workspaceId,
              teamId: agent.teamId,
            },
            definition,
            version: agent.version,
            at: this.clock.now(),
            calendar: this.calendar,
          }),
        );
      }
    }
  }

  private async carryOver(agent: Agent, routine: Routine): Promise<void> {
    const definition = agent.routines.find((each) => each.key === routine.key);
    const now = this.clock.now();
    const next = definition
      ? routine.redeclare(definition, agent.version, now, this.calendar)
      : routine.cancel(RoutineAuthor.terraform, now);

    if (next !== routine) {
      await this.routines.save(next);
    }
  }
}
