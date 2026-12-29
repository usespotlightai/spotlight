import type { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** The agent has no room left under its ceiling this month. Told once for each ceiling. */
export class CeilingReached implements DomainEvent {
  readonly kind = 'agent-spend.ceiling-reached';

  constructor(
    readonly agentId: AgentId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly name: string,
    readonly managedBy: 'app' | 'terraform',
    readonly month: SpendingMonth,
    readonly ceiling: number,
    readonly at: Date,
  ) {}
}
