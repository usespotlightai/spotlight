import { WakeUpsInMemory } from '@agents/application/services/agents-in-memory.fake-spec';
import { ForgetAgents } from '@agents/application/services/forget-agents.service';
import type { AgentSpendRepository } from '@agents/domain/repositories/agent-spend.repository';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import { causeOf, JUNO, NOON } from '@agents/domain/woken-agent.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

describe('ForgetAgents', () => {
  it('says that an open wake-up is over before it deletes it', async () => {
    const wakeUps = new WakeUpsInMemory();
    const forget = new ForgetAgents(
      partial<NotebookRepository>({}),
      partial<RoutineRepository>({}),
      partial<AgentSpendRepository>({}),
      wakeUps.port,
      { now: () => NOON, sleep: async () => {} },
    );

    await wakeUps.waiting('wake_1', NOON, causeOf('tag', 'task-tagged'));
    await forget.wakeUpsOf(JUNO.id);

    expect(wakeUps.stored).toEqual([]);
    expect(wakeUps.kinds).toContain('wake-up.cancelled');
  });
});
