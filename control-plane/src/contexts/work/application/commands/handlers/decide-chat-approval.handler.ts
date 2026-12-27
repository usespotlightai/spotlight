import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { DecideChatApprovalCommand } from '@work/application/commands/chat.commands';
import { ChatApprovalTold } from '@work/application/rendering/chat-approval-told';
import type { ChatLoader } from '@work/application/services/chat-loader.service';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import { rereadingChatOnConflict } from '@work/application/services/rereading-chat-on-conflict';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';

export class DecideChatApprovalHandler implements CommandHandlerPort<
  DecideChatApprovalCommand,
  void
> {
  constructor(
    private readonly loader: ChatLoader,
    private readonly chats: ChatRepository,
    private readonly access: WorkAccess,
    private readonly people: PersonReaderPort,
    private readonly dispatch: ChatDispatching,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: DecideChatApprovalCommand): Promise<void> {
    try {
      // Opening the chat marks it as read, often at the same moment.
      await rereadingChatOnConflict(() =>
        this.transaction.inTransaction(async () => {
          const chat = await this.loader.openedBy(
            command.teamId,
            command.chatId,
            command.decidedBy,
          );
          const by = UserId.of(command.decidedBy);

          (await this.access.standingOn(chat.teamId, by)).assertActsOnTasks(
            () => new UnknownChatError(command.chatId),
          );

          const position = MessagePosition.of(command.position);
          const approval = chat.approvalAt(position);
          const reason = command.reason.trim();
          const decided = chat.decideApproval({
            position,
            decision: command.decision,
            by,
            reason,
            edits: command.edits,
            told: ChatMessageBody.of(
              ChatApprovalTold.text({
                by: (await this.people.find(by))?.name ?? 'Someone',
                tool: approval.subject.name,
                decision: command.decision,
                reason,
                changed: command.edits
                  ? approval.changedBy(command.edits)
                  : null,
              }),
            ),
            at: this.clock.now(),
          });

          await this.chats.save(
            decided.wantsFollowUp
              ? await this.dispatch.takenUp(decided)
              : decided,
          );
        }),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
