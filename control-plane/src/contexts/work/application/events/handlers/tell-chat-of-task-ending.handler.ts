import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';

export class TellChatOfTaskEnding {
  constructor(
    private readonly chats: ChatRepository,
    private readonly transaction: TransactionPort,
    private readonly standIns: Pick<MainChatStandIns, 'holderOf'>,
  ) {}

  async on(event: TaskEndingReported): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const proposer = await this.chats.find(event.chatId);
      const holder = proposer && (await this.standIns.holderOf(proposer));
      const chat = holder?.equals(event.chatId)
        ? proposer
        : holder && (await this.chats.find(holder));
      const told = chat?.heardEnding(event.ending, event.at);

      if (told && told !== chat) {
        await this.chats.save(told);
      }
    });
  }
}
