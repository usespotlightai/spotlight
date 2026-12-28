import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { WakeUpRefusal } from '@agents/domain/value-objects/wake-up-state';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

/** Whether an agent may start things by itself now. */
export class AgentCeiling {
  constructor(
    private readonly agents: AgentRepository,
    private readonly spends: AgentSpendRepository,
    private readonly clock: ClockPort,
  ) {}

  /** Null when it may. */
  async stopping(agent: Agent): Promise<WakeUpRefusal | null> {
    const standing = agent.standing(await this.isStopped(agent.id));

    return standing === 'active' ? null : standing;
  }

  async isStopped(agentId: AgentId): Promise<boolean> {
    return (await this.stoppedAmong([agentId])).length > 0;
  }

  stoppedAmong(agentIds: readonly AgentId[]): Promise<readonly AgentId[]> {
    return this.spends.stoppedAmong(
      agentIds,
      SpendingMonth.at(this.clock.now()),
    );
  }

  /** Compares what it spent with its ceiling again, after one of them changed. */
  async weigh(agentId: AgentId): Promise<void> {
    const now = this.clock.now();
    const agent = await this.agents.withId(agentId);
    const spend = await this.spends.of(agentId, SpendingMonth.at(now));

    if (!agent || !spend) {
      return;
    }

    const weighed = spend.weigh(agent, now);

    if (weighed !== spend) {
      await this.spends.save(weighed);
    }
  }
}
