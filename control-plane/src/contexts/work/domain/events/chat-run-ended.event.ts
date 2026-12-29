import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export class ChatRunEnded implements DomainEvent {
  readonly kind = 'chat.run-ended';

  constructor(
    readonly chatId: ChatId,
    readonly workspaceId: WorkspaceId,
    // The one person who can read the chat. Null when its team can.
    readonly reader: UserId | null,
    readonly runId: RunId,
    readonly keptSession: boolean,
    // By a person, or by Spotlight as its wake-up took too long. Missing from an event of an older server.
    readonly stopped = false,
  ) {}
}
