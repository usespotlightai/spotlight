import type { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface WokenAgent {
  readonly id: AgentId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
}

/** It waits for its turn. */
export class WakeUpRequested implements DomainEvent {
  readonly kind = 'wake-up.requested';

  constructor(
    readonly wakeUpId: WakeUpId,
    readonly agent: WokenAgent,
    readonly at: Date,
  ) {}
}
