import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { StartThreadCommand } from '@work/application/commands/chat.commands';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import type { TeamThreads } from '@work/application/services/team-threads.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';

export class StartThreadHandler implements CommandHandlerPort<
  StartThreadCommand,
  string
> {
  constructor(
    private readonly threads: TeamThreads,
    private readonly chats: ChatRepository,
    private readonly files: FilesLoader,
    private readonly dispatch: ChatDispatching,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: StartThreadCommand): Promise<string> {
    try {
      const by = UserId.of(command.by);
      const agent = await this.threads.agentFor(command, by);
      const attachments = await this.files.handedOver(
        agent.workspaceId,
        command.attachments,
      );
      const body = ChatMessageBody.fromInput(command.body, attachments);

      return await this.transaction.inTransaction(async () => {
        // Keeps the main chat, which goes first when the agent is deleted. So no thread is left behind.
        const main = await this.chats.mainOf(agent.id);

        if (!main) {
          throw new UnknownChatError(agent.id.value);
        }

        const thread = await this.dispatch.takenUp(
          Chat.startThreadInTeam({
            ...(await this.threads.setupOf(agent, main)),
            startedBy: by,
            body,
            attachments,
            timeZone: command.timeZone,
            now: this.clock.now(),
          }),
        );

        await this.chats.add(thread);
        await this.files.takenIn(agent.workspaceId, attachments);

        return thread.id.value;
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
