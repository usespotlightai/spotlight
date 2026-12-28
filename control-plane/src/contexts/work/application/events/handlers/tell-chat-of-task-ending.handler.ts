import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';

export class TellChatOfTaskEnding {
  constructor(
    private readonly chats: ChatRepository,
    private readonly transaction: TransactionPort,
  ) {}

  async on(event: TaskEndingReported): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const chat = await this.chats.find(event.chatId);
      const told = chat?.heardEnding(event.ending, event.at);

      if (told && told !== chat) {
        await this.chats.save(told);
      }
    });
  }
}
