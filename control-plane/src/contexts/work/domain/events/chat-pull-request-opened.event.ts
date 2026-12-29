import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export class ChatPullRequestOpened implements DomainEvent {
  readonly kind = 'chat.pull-request-opened';

  constructor(
    readonly chatId: ChatId,
    readonly workspaceId: WorkspaceId,
    // The one person who can read the chat. Null when its team can.
    readonly reader: UserId | null,
    readonly taskId: TaskId,
  ) {}
}
