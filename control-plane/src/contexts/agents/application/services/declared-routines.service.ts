import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

/** Gives an agent the routines that Terraform declares on it, and takes away those it no longer declares. */
export class DeclaredRoutines {
  constructor(
    private readonly agents: AgentRepository,
    private readonly routines: RoutineRepository,
    private readonly calendar: RoutineCalendar,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  /** Reads the agent as it is now, so it can run again at any time. */
  async follow(agentId: AgentId): Promise<void> {
    const agent = await this.agents.withId(agentId);
    const declared = await this.declaredOn(agentId);
    const keys = new Set([
      ...declared.flatMap((each) => (each.key === null ? [] : [each.key])),
      ...(agent?.routines.map((each) => each.key) ?? []),
    ]);

    for (const key of keys) {
      await this.transaction.inTransaction(() => this.followOne(agentId, key));
    }
  }

  // The agent stays as it is until the routine is stored, so that no older declaration takes the place of a newer one.
  private async followOne(agentId: AgentId, key: string): Promise<void> {
    const agent = await this.agents.locked(agentId);

    if (!agent) {
      return;
    }

    const known = (await this.declaredOn(agentId)).find(
      (each) => each.key === key,
    );
    const next = this.declaredBy(agent, key, known);

    if (next && next !== known) {
      await this.routines.save(next);
    }
  }

  private declaredBy(
    agent: Agent,
    key: string,
    known: Routine | undefined,
  ): Routine | undefined {
    const definition = agent.routines.find((each) => each.key === key);
    const now = this.clock.now();

    if (!definition) {
      return known?.cancel(RoutineAuthor.terraform, now);
    }

    return known
      ? known.redeclare(definition, agent.version, now, this.calendar)
      : Routine.declare({
          id: RoutineId.of(this.ids.generate()),
          agent: {
            id: agent.id,
            workspaceId: agent.workspaceId,
            teamId: agent.teamId,
          },
          definition,
          version: agent.version,
          at: now,
          calendar: this.calendar,
        });
  }

  private async declaredOn(agentId: AgentId): Promise<readonly Routine[]> {
    return (await this.routines.ofAgent(agentId)).filter(
      (each) => each.isDeclared,
    );
  }
}
