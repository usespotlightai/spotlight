import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { ChatsWithoutAgentDto } from '@work/application/dto/chats-without-agent.dto';
import type { ChatsWithoutAgentPort } from '@work/application/ports/chats-without-agent.port';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export interface ChatsWithoutAgentPage {
  readonly after: ChatId | null;
  readonly limit: number;
  // Without it, the chats are only counted.
  readonly deletes: boolean;
}

type Outcome = 'deleted' | 'left' | 'failed';

/** Deletes the chats from before each chat had an agent. A task that came from one stays, also while it is held for it: its person can still send it to the line. */
export class DeleteChatsWithoutAgent {
  constructor(
    private readonly found: ChatsWithoutAgentPort,
    private readonly chats: Pick<ChatRepository, 'findUnchanging' | 'remove'>,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async page({
    after,
    limit,
    deletes,
  }: ChatsWithoutAgentPage): Promise<ChatsWithoutAgentDto> {
    const { ids, tasks, ...counts } = await this.found.page(after, limit);
    const outcomes: Outcome[] = [];

    if (deletes) {
      for (const id of ids) {
        outcomes.push(await this.outcomeOf(id));
      }
    }

    const deleted = outcomes.filter((each) => each === 'deleted').length;
    const failed = outcomes.filter((each) => each === 'failed').length;

    if (deletes) {
      this.logger.info(
        { chats: ids.length, deleted, failed },
        'Deleted chats without an agent',
      );
    }

    return {
      ...counts,
      chats: ids.length,
      keptTasks: tasks,
      deleted,
      failed,
      next:
        ids.length < limit
          ? null
          : (itemAt(ids, ids.length - 1)?.value ?? null),
    };
  }

  // One that fails keeps none of the others on the page.
  private async outcomeOf(id: ChatId): Promise<Outcome> {
    try {
      return (await this.delete(id)) ? 'deleted' : 'left';
    } catch (error) {
      this.logger.error(
        { err: error, chatId: id.value },
        'Could not delete a chat without an agent',
      );

      return 'failed';
    }
  }

  private delete(id: ChatId): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      const chat = await this.chats.findUnchanging(id);

      if (!chat || chat.scope.agent !== null) {
        return false;
      }

      await this.chats.remove(chat.deleted());

      return true;
    });
  }
}
