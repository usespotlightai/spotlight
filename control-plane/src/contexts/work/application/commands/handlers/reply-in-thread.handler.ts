import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ReplyInThreadCommand } from '@work/application/commands/chat.commands';
import type { ProcessedEventsPort } from '@work/application/ports/processed-events.port';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { messageKey } from '@work/application/services/message-key';
import type { TeamThreads } from '@work/application/services/team-threads.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';

export class ReplyInThreadHandler implements CommandHandlerPort<
  ReplyInThreadCommand,
  string
> {
  constructor(
    private readonly threads: TeamThreads,
    private readonly chats: ChatRepository,
    private readonly files: FilesLoader,
    private readonly dispatch: ChatDispatching,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly processed: ProcessedEventsPort,
  ) {}

  async execute(command: ReplyInThreadCommand): Promise<string> {
    try {
      const by = UserId.of(command.by);
      const agent = await this.threads.agentFor(command, by);
      const from = MessagePosition.of(command.startedFrom);
      const attachments = await this.files.handedOver(
        agent.workspaceId,
        command.attachments,
      );
      const message = {
        body: ChatMessageBody.fromInput(command.body, attachments),
        attachments,
        timeZone: command.timeZone,
      };

      return await this.transaction.inTransaction(async () => {
        // Keeps the main chat, so that two people who reply at once get one thread.
        const main = await this.chats.mainOf(agent.id);

        const about = main && firstOf(main.messagesAt([from]));

        if (!main || !about) {
          throw new UnknownChatError(agent.id.value);
        }

        const at = this.clock.now();
        const open = await this.chats.threadFrom(agent.id, from);

        const repeated =
          command.messageId !== null &&
          !(await this.processed.markProcessed(
            agent.workspaceId,
            messageKey(command.by, command.messageId),
            at,
          ));

        if (repeated && open) {
          return open.id.value;
        }

        const thread = open
          ? open.addMessage({ by, ...message, at })
          : Chat.startThread({
              ...(await this.threads.setupOf(agent, main)),
              startedFrom: from,
              about: about.subject,
              startedBy: by,
              ...message,
              now: at,
            });
        const taken = thread.wantsFollowUp
          ? await this.dispatch.takenUp(thread)
          : thread;

        await (open ? this.chats.save(taken) : this.chats.add(taken));
        await this.files.takenIn(agent.workspaceId, attachments);

        return taken.id.value;
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
