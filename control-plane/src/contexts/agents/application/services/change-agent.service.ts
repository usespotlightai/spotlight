import type { PeoplePort } from '@agents/application/ports/people.port';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { TeamStanding } from '@agents/domain/services/agent-rights';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

type Change = (
  agent: Agent,
  standing: TeamStanding,
  made: { readonly at: Date; readonly by: ChangeActor },
) => Agent;

/** Changes an agent for a person who sees its team. The agent decides whether that person may. */
export class ChangeAgent {
  constructor(
    private readonly people: PeoplePort,
    private readonly agents: AgentRepository,
    private readonly clock: ClockPort,
  ) {}

  /** False when there is no such agent for this person. */
  async change(id: AgentId, actor: Actor, change: Change): Promise<boolean> {
    const agent = await this.agents.withId(id);
    const standing = agent
      ? await this.people.standingOn(agent.teamId, actor.principal)
      : null;

    if (!agent || !standing) {
      return false;
    }

    const changed = change(agent, standing, {
      at: this.clock.now(),
      by: ChangeActor.of(actor, agent.workspaceId),
    });

    if (changed !== agent) {
      await this.agents.save(changed);
    }

    return true;
  }
}
