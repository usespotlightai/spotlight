import type { CeilingHold } from '@agents/application/ports/agents.port';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { AgentStanding } from '@agents/domain/value-objects/agent-standing';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { WakeUpRefusal } from '@agents/domain/value-objects/wake-up-state';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

const refusalOf = (standing: AgentStanding): WakeUpRefusal | null =>
  standing === 'active' ? null : standing;

/** Whether an agent may start things by itself now. */
export class AgentCeiling {
  constructor(
    private readonly agents: AgentRepository,
    private readonly spends: AgentSpendRepository,
    private readonly clock: ClockPort,
  ) {}

  /** Why it may start nothing by itself, not even for a question of a task. Null when it may. */
  async stopping(agent: Agent): Promise<WakeUpRefusal | null> {
    return refusalOf(agent.standing(await this.isStopped(agent.id)));
  }

  /** Why its own work rests, such as its routines. It may still answer questions of tasks. Null when it may go on. */
  async resting(agent: Agent): Promise<WakeUpRefusal | null> {
    return refusalOf(
      agent.standing(
        await this.spends.holdsOwnWork(
          agent.id,
          SpendingMonth.at(this.clock.now()),
        ),
      ),
    );
  }

  async holdOf(agentId: AgentId): Promise<CeilingHold> {
    const spend = await this.spends.of(
      agentId,
      SpendingMonth.at(this.clock.now()),
    );

    if (spend?.stopped) {
      return 'at-ceiling';
    }

    return spend?.resting ? 'near-ceiling' : 'none';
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
