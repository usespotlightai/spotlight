import type { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import type { ConfigurationChanged } from '@shared-kernel/domain/events/configuration-changed';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** An agent that was added in the app is managed by Terraform from now on. */
export class AgentAdopted implements ConfigurationChanged {
  readonly kind = 'agent.adopted';

  constructor(
    readonly agentId: AgentId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly name: AgentName,
    readonly at: Date,
    readonly change: ConfigurationChange,
  ) {}
}
