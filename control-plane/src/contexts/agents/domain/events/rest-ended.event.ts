import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** An agent no longer rests near its ceiling: somebody raised it, a new month began, or the ceiling is reached. */
export class RestEnded implements DomainEvent {
  readonly kind = 'agent-spend.rest-ended';

  constructor(
    readonly agentId: AgentId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly stoppedAt: Date | null,
    readonly at: Date,
  ) {}
}
