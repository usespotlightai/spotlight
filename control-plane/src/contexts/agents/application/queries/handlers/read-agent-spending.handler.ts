import type { AgentSpendingDto } from '@agents/application/dto/agent-activity.dto';
import type { ReadAgentSpendingQuery } from '@agents/application/queries/read-agent-spending.query';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadAgentSpendingHandler implements QueryHandlerPort<
  ReadAgentSpendingQuery,
  AgentSpendingDto | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly spends: AgentSpendRepository,
    private readonly clock: ClockPort,
  ) {}

  async execute(
    query: ReadAgentSpendingQuery,
  ): Promise<AgentSpendingDto | null> {
    try {
      const seen = await this.agents.of(query.agentId, query.viewerId);

      if (!seen) {
        return null;
      }

      const month = SpendingMonth.at(this.clock.now());
      const spend = await this.spends.of(seen.agent.id, month);

      return {
        month: month.value,
        spent: spend?.spent ?? 0,
        estimated: spend?.estimated ?? false,
        ceiling: seen.agent.monthlyCeiling.dollars,
        atCeiling: spend?.stopped ?? false,
        resting: spend?.resting ?? false,
        startsAgainAt: month.endsAt,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
