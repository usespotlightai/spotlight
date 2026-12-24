import type { SandboxRetirementPort } from '@runners/application/ports/sandbox-retirement.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export class RetireChatSandbox {
  constructor(
    private readonly chats: ChatRepository,
    private readonly sandboxes: SandboxRetirementPort,
  ) {}

  // Goes by the chat as it is now, so events that come late or in another order do no harm.
  async on(event: { chatId: ChatId; workspaceId: WorkspaceId }): Promise<void> {
    const chat = await this.chats.findUnchanging(event.chatId);
    const workspaceId = event.workspaceId.value;
    const key = WorkRequesters.chatWorkingCopyKey(event.chatId);

    if (!chat || chat.keepsNoLiveWorkingCopy) {
      await this.sandboxes.retire(workspaceId, key);
    } else {
      await this.sandboxes.keepOpen(workspaceId, key);
    }
  }
}
