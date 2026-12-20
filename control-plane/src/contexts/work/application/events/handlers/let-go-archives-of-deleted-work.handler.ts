import type { GoneArchiveHoldersPort } from '@runs/application/ports/gone-archive-holders.port';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import type { TaskDeleted } from '@work/domain/events/task-deleted.event';

// Runs in the transaction that deletes the task or chat, so the archives of its working copy are never left with a
// holder that runs cannot see is gone.
export class LetGoArchivesOfDeletedWork {
  constructor(private readonly holders: GoneArchiveHoldersPort) {}

  onTaskDeleted(event: TaskDeleted): Promise<void> {
    return this.holders.gone(
      event.workspaceId.value,
      WorkRequesters.taskWorkingCopyKey(event.taskId),
    );
  }

  onChatDeleted(event: ChatDeleted): Promise<void> {
    return this.holders.gone(
      event.workspaceId.value,
      WorkRequesters.chatWorkingCopyKey(event.chatId),
    );
  }
}
