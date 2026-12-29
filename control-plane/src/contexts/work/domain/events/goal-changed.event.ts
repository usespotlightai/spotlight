import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';

const GOAL_CHANGES = [
  'proposed',
  'approved',
  'dismissed',
  'replanned',
  'terms-proposed',
  'terms-approved',
  'terms-dismissed',
  'terms-withdrawn',
  'achieved',
  'stopped',
  'reopened',
] as const;

export type GoalChange = (typeof GOAL_CHANGES)[number];

export class GoalChanged implements DomainEvent {
  readonly kind = 'goal.changed';

  constructor(
    readonly goalId: GoalId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly agent: AgentId,
    readonly chatId: ChatId,
    readonly change: GoalChange,
    // Null when the agent did it.
    readonly by: UserId | null,
    readonly at: Date,
  ) {}
}
