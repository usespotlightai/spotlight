import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import type { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import type { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export class ProposalAccepted implements DomainEvent {
  readonly kind = 'proposal.accepted';

  constructor(
    readonly origin: ProposalOrigin,
    readonly workspaceId: WorkspaceId,
    readonly placement: ProposalPlacement,
    readonly title: TaskTitle,
    readonly description: TaskDescription | null,
    readonly base: Branch | null,
    readonly attachments: readonly Attachment[],
    // Null when the agent that proposed it started it.
    readonly acceptedBy: UserId | null,
    readonly blockedBy: readonly TaskId[] = [],
    readonly startedByAgent: AgentStart | null = null,
    // The one person who can read the chat it was made in. Null when its team can, and for one that a task made.
    readonly reader: UserId | null = null,
  ) {}
}
