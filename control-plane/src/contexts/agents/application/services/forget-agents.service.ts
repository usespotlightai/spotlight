import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

const AT_ONCE = 100;

/** Deletes what Spotlight keeps about an agent that is gone, one at a time. */
export class ForgetAgents {
  constructor(
    private readonly notebooks: NotebookRepository,
    private readonly routines: RoutineRepository,
    private readonly spends: AgentSpendRepository,
    private readonly wakeUps: WakeUpRepository,
  ) {}

  async notebookOf(agentId: AgentId): Promise<void> {
    const notebook = await this.notebooks.ofAgent(agentId);

    if (notebook) {
      await this.notebooks.save(notebook.delete());
    }
  }

  async routinesOf(agentId: AgentId): Promise<void> {
    for (const routine of await this.routines.allOf(agentId)) {
      await this.routines.save(routine.delete());
    }
  }

  async spendingOf(agentId: AgentId): Promise<void> {
    for (const month of await this.spends.allOf(agentId)) {
      await this.spends.save(month.delete());
    }
  }

  async wakeUpsOf(agentId: AgentId): Promise<void> {
    let some = await this.wakeUps.someOf(agentId, AT_ONCE);

    while (some.length > 0) {
      for (const wakeUp of some) {
        await this.wakeUps.save(wakeUp.delete());
      }

      some = await this.wakeUps.someOf(agentId, AT_ONCE);
    }
  }
}
