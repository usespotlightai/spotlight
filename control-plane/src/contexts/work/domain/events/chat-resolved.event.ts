import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export class ChatResolved implements DomainEvent {
  readonly kind = 'chat.resolved';

  constructor(
    readonly chatId: ChatId,
    readonly workspaceId: WorkspaceId,
    // The one person who can read the chat. Null when its team can.
    readonly reader: UserId | null,
    readonly at: Date,
  ) {}
}
