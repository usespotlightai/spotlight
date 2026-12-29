import type { HarnessesPort } from '@agents/application/ports/harnesses.port';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** Gives each agent of a workspace that has no harness yet the first one its team can use. */
export class SettleHarnesses {
  constructor(
    private readonly agents: AgentRepository,
    private readonly harnesses: HarnessesPort,
    private readonly clock: ClockPort,
  ) {}

  async settleIn(workspaceId: WorkspaceId): Promise<void> {
    const waiting = (await this.agents.ofWorkspace(workspaceId)).filter(
      (each) => !each.harness,
    );

    if (waiting.length === 0) {
      return;
    }

    const usable = await this.harnesses.usableIn(workspaceId);

    for (const agent of waiting) {
      const settled = agent.settleHarness(usable, {
        at: this.clock.now(),
        by: ChangeActor.spotlight(workspaceId),
      });

      if (settled !== agent) {
        await this.agents.save(settled);
      }
    }
  }
}
