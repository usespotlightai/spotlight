import type {
  PeoplePort,
  StandingOnTeam,
} from '@agents/application/ports/people.port';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { AgentChangeNotAllowedError } from '@agents/domain/exceptions/agent-change-not-allowed.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

interface SeenAgent {
  readonly agent: Agent;
  readonly standing: StandingOnTeam;
}

/** An agent as one person meets it. */
export class SeenAgents {
  constructor(
    private readonly people: PeoplePort,
    private readonly agents: AgentRepository,
  ) {}

  /** Null when there is no such agent for this person. */
  async of(agentId: string, viewerId: string): Promise<SeenAgent | null> {
    const agent = await this.agents.withId(AgentId.of(agentId));
    const standing =
      agent &&
      (await this.people.standingOn(
        agent.teamId,
        PersonPrincipal.of(UserId.of(viewerId)),
      ));

    return standing && { agent, standing };
  }

  /** For what a person does with its routines. Refuses one who does not act on its team. */
  async actedOnBy(agentId: string, userId: string): Promise<SeenAgent | null> {
    const seen = await this.of(agentId, userId);

    if (seen && !seen.standing.actsOnTeam) {
      throw AgentChangeNotAllowedError.outsideTeam();
    }

    return seen;
  }

  /** For what only the members of its team read, such as its notebook. */
  async sharedWith(agentId: string, userId: string): Promise<SeenAgent | null> {
    const seen = await this.of(agentId, userId);

    if (seen && !seen.standing.isMember) {
      throw AgentChangeNotAllowedError.membersOnly();
    }

    return seen;
  }
}
