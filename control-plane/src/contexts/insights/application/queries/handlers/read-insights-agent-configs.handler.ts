import type { InsightsAgentConfigsDto } from '@insights/application/dto/insights-changes.dto';
import { periodOf } from '@insights/application/dto/insights.dto';
import type { InsightsReaderPort } from '@insights/application/ports/insights-reader.port';
import type { ReadInsightsAgentConfigsQuery } from '@insights/application/queries/read-insights-agent-configs.query';
import type { TeamScopes } from '@insights/application/services/team-scopes.service';
import {
  agentConfigsFrom,
  MIN_AGENT_CONFIG_RUNS,
} from '@insights/domain/services/agent-config-comparison';
import {
  requestedRunSizeOf,
  SIZE_BOUNDS,
} from '@insights/domain/services/run-size';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadInsightsAgentConfigsHandler implements QueryHandlerPort<
  ReadInsightsAgentConfigsQuery,
  InsightsAgentConfigsDto
> {
  constructor(
    private readonly scopes: TeamScopes,
    private readonly reader: InsightsReaderPort,
  ) {}

  async execute(
    query: ReadInsightsAgentConfigsQuery,
  ): Promise<InsightsAgentConfigsDto> {
    try {
      const size = requestedRunSizeOf(query.size);
      const { access, period } = await this.scopes.scope(
        query.teamId,
        query.principal,
        query.period,
      );
      const counts = await this.reader.agentConfigCounts(
        {
          workspaceId: access.workspaceId,
          teamId: access.teamId,
          period,
        },
        { stationId: query.stationId, size },
      );
      const compared = agentConfigsFrom(counts.agentConfigs);

      return {
        period: periodOf(period),
        stationId: query.stationId,
        size,
        sizes: SIZE_BOUNDS,
        minRuns: MIN_AGENT_CONFIG_RUNS,
        currency: compared.currency,
        agentConfigs: compared.agentConfigs,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
