import type { AgentSettingsDto } from '@agents/application/dto/team-agent.dto';
import { TeamAgentMapper } from '@agents/application/mappers/team-agent.mapper';
import type { ReadAgentQuery } from '@agents/application/queries/read-agent.query';
import type { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadAgentHandler implements QueryHandlerPort<
  ReadAgentQuery,
  AgentSettingsDto | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly ceiling: AgentCeiling,
  ) {}

  async execute(query: ReadAgentQuery): Promise<AgentSettingsDto | null> {
    try {
      const seen = await this.agents.of(query.agentId, query.viewerId);

      return (
        seen &&
        TeamAgentMapper.toSettings(
          seen.agent,
          await this.ceiling.isStopped(seen.agent.id),
          seen.standing,
        )
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
