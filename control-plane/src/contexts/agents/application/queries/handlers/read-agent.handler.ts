import type { AgentSettingsDto } from '@agents/application/dto/team-agent.dto';
import { TeamAgentMapper } from '@agents/application/mappers/team-agent.mapper';
import type { PeoplePort } from '@agents/application/ports/people.port';
import type { ReadAgentQuery } from '@agents/application/queries/read-agent.query';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ReadAgentHandler implements QueryHandlerPort<
  ReadAgentQuery,
  AgentSettingsDto | null
> {
  constructor(
    private readonly people: PeoplePort,
    private readonly agents: AgentRepository,
  ) {}

  async execute(query: ReadAgentQuery): Promise<AgentSettingsDto | null> {
    try {
      const agent = await this.agents.withId(AgentId.of(query.agentId));
      const standing = agent
        ? await this.people.standingOn(
            agent.teamId,
            PersonPrincipal.of(UserId.of(query.viewerId)),
          )
        : null;

      return agent && standing
        ? TeamAgentMapper.toSettings(agent, standing)
        : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
