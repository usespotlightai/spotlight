import { AgentChangeNotAllowedError } from '@agents/domain/exceptions/agent-change-not-allowed.error';
import { AgentManagedInTerraformError } from '@agents/domain/exceptions/agent-managed-in-terraform.error';
import type { AgentManager } from '@agents/domain/value-objects/agent-manager.vo';
import type { AgentName } from '@agents/domain/value-objects/agent-name.vo';

/** Where a person stands with the team of an agent. */
export interface TeamStanding {
  // A member of the team, or an admin of its workspace.
  readonly actsOnTeam: boolean;
  readonly isAdmin: boolean;
  // Belongs to the team, so an admin who only manages it does not.
  readonly isMember: boolean;
}

interface OwnedAgent {
  readonly name: AgentName;
  readonly managedBy: AgentManager;
}

/**
 * Who may do what to an agent in the app:
 *
 * | Act | Member of its team | Workspace admin | Managed by Terraform |
 * |---|---|---|---|
 * | Add one | yes | yes | |
 * | Pause, resume | yes | yes | the same |
 * | Name, look, role, prompt, harness, model, effort | yes | yes | nobody |
 * | Tools, lines, ceiling, delete | no | yes | nobody |
 * | Plan, change, cancel, resume a routine they see | yes | yes | the same |
 * | Read and write the notebook | yes | only as a member | the same |
 *
 * Terraform changes an agent through the resource API, which asks for a token that configures the workspace.
 */
export class AgentRights {
  private constructor(
    private readonly agent: OwnedAgent,
    private readonly standing: TeamStanding,
  ) {}

  static over(agent: OwnedAgent, standing: TeamStanding): AgentRights {
    return new AgentRights(agent, standing);
  }

  static assertAdds(standing: TeamStanding): void {
    if (!standing.actsOnTeam) {
      throw AgentChangeNotAllowedError.outsideTeam();
    }
  }

  static assertKeepsRoutines(standing: TeamStanding): void {
    AgentRights.assertAdds(standing);
  }

  static assertSharesNotebook(standing: TeamStanding): void {
    if (!standing.isMember) {
      throw AgentChangeNotAllowedError.membersOnly();
    }
  }

  get pauses(): boolean {
    return this.standing.actsOnTeam;
  }

  get describes(): boolean {
    return this.pauses && this.agent.managedBy === 'app';
  }

  get limits(): boolean {
    return this.describes && this.standing.isAdmin;
  }

  assertPauses(): void {
    AgentRights.assertAdds(this.standing);
  }

  assertDescribes(): void {
    this.assertPauses();

    if (!this.describes) {
      throw new AgentManagedInTerraformError(this.agent.name.value);
    }
  }

  assertLimits(): void {
    this.assertDescribes();

    if (!this.limits) {
      throw AgentChangeNotAllowedError.forAdmins();
    }
  }
}
