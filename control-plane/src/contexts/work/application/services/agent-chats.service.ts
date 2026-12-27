import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';

export interface OwnedAgent {
  readonly id: AgentId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly name: string;
}

// Keeps the chats of an agent in step with the agent.
export class AgentChats {
  constructor(
    private readonly chats: ChatRepository,
    private readonly dispatch: ChatDispatching,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  // Opens its main chat, and starts what waits there. Safe to repeat.
  async follow(agent: OwnedAgent): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const main = await this.chats.mainOf(agent.id);

      if (!main) {
        const opened = Chat.openMain({
          workspaceId: agent.workspaceId,
          teamId: agent.teamId,
          agent: agent.id,
          title: ChatTitle.of(agent.name),
          now: this.clock.now(),
          newId: () => this.ids.generate(),
        });

        await this.chats.add(await this.dispatch.takenUp(opened));
        return;
      }

      const taken = main.wantsFollowUp
        ? await this.dispatch.takenUp(main)
        : main;

      if (taken !== main) {
        await this.chats.save(taken);
      }
    });
  }

  // The team's chats go with the agent. Each private chat stays with its person.
  async letGo(agentId: AgentId): Promise<void> {
    for (const id of await this.chats.idsOfAgent(agentId)) {
      await this.transaction.inTransaction(() => this.letGoOf(id));
    }
  }

  private async letGoOf(id: ChatId): Promise<void> {
    const chat = await this.chats.find(id);

    if (!chat) {
      return;
    }

    if (chat.scope.isShared) {
      await this.chats.remove(chat.deleted());
      this.logger.debug({ chatId: id.value }, 'Deleted a chat of an agent');
    } else {
      await this.chats.save(chat.withoutAgent());
    }
  }
}
