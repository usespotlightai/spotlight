import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** An agent that was at its ceiling has room again: somebody raised it, or a new month began. It may still rest near the new one. */
export class CeilingLifted implements DomainEvent {
  readonly kind = 'agent-spend.ceiling-lifted';

  constructor(
    readonly agentId: AgentId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly stoppedAt: Date | null,
    readonly at: Date,
  ) {}
}
