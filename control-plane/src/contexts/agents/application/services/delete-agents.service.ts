import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** Deletes the agents of a team or workspace that is gone. */
export class DeleteAgents {
  constructor(
    private readonly agents: AgentRepository,
    private readonly clock: ClockPort,
  ) {}

  async ofTeam(teamId: TeamId): Promise<void> {
    await this.delete(await this.agents.ofTeam(teamId));
  }

  async ofWorkspace(workspaceId: WorkspaceId): Promise<void> {
    await this.delete(await this.agents.ofWorkspace(workspaceId));
  }

  private async delete(agents: readonly Agent[]): Promise<void> {
    for (const agent of agents) {
      await this.agents.save(
        agent.remove({
          at: this.clock.now(),
          by: ChangeActor.spotlight(agent.workspaceId),
        }),
      );
    }
  }
}
