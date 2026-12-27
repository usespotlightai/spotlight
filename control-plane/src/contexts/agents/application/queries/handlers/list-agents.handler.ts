import type { TeamAgentDto } from '@agents/application/dto/team-agent.dto';
import { TeamAgentMapper } from '@agents/application/mappers/team-agent.mapper';
import type { PeoplePort } from '@agents/application/ports/people.port';
import type { ListAgentsQuery } from '@agents/application/queries/list-agents.query';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

/** The agents of every team that the person sees, oldest first. */
export class ListAgentsHandler implements QueryHandlerPort<
  ListAgentsQuery,
  readonly TeamAgentDto[] | null
> {
  constructor(
    private readonly people: PeoplePort,
    private readonly agents: AgentRepository,
  ) {}

  async execute(
    query: ListAgentsQuery,
  ): Promise<readonly TeamAgentDto[] | null> {
    try {
      const teams = await this.people.standingsIn(
        query.slug,
        UserId.of(query.viewerId),
      );

      if (!teams) {
        return null;
      }

      const workspaceId = firstOf(teams)?.workspaceId;

      if (!workspaceId) {
        return [];
      }

      return (await this.agents.ofWorkspace(workspaceId))
        .filter((agent) =>
          teams.some((team) => team.teamId.equals(agent.teamId)),
        )
        .map((agent) => TeamAgentMapper.toDto(agent));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
