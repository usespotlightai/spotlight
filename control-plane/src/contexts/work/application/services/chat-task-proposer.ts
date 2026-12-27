import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { ChatToolContext } from '@work/application/ports/integration-tools.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { AttachmentCopies } from '@work/application/services/attachment-copies';
import {
  type ProposalAnswer,
  type ProposalRequest,
  ProposalRequests,
} from '@work/application/services/proposal-request';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatVersionConflictError } from '@work/domain/exceptions/chat-version-conflict.error';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ProposalList } from '@work/domain/services/proposal-list';
import { proposalPlacementWithin } from '@work/domain/services/proposal-placement-within';
import { PROPOSE_TASK } from '@work/domain/value-objects/built-in-tools';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';

export class ChatTaskProposer {
  constructor(
    private readonly chats: ChatRepository,
    private readonly lines: LineMapsPort,
    private readonly tasks: Pick<TaskRepository, 'blockersAmong'>,
    private readonly copies: AttachmentCopies,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async propose(
    { runId, chatId, teamId }: ChatToolContext,
    request: ProposalRequest,
    // Decides in the same transaction what becomes of it at once. Without it, it waits for a person.
    decided: () => Promise<
      (proposed: Chat, position: MessagePosition) => Chat
    > = async () => (proposed) => proposed,
  ): Promise<ProposalAnswer> {
    const [chat, lines] = await Promise.all([
      this.found(chatId),
      this.lines.ofTeam(teamId),
    ]);
    const blockedByTasks = await ProposalRequests.openTasksAmong(
      PROPOSE_TASK,
      { tasks: this.tasks, lines: this.lines },
      { workspaceId: chat.workspaceId, teamId },
      request.blockedByTasks,
    );
    const placement = proposalPlacementWithin(lines, request.named);
    const position = chat.proposalPositionFor(runId).value;
    const attachments = await this.copies.copy(
      chat.workspaceId,
      chat.attachmentsOf(request.attach),
      (place) => `${chat.id.value}-${position}-${place}`,
    );
    const proposeIn = async (current: Chat): Promise<Chat> => {
      const then = await decided();
      const at = this.clock.now();
      const next = then(
        current.propose({
          runId,
          placement,
          title: request.title,
          description: request.description,
          base: request.base,
          replaces: request.replaces,
          blockedBy: request.blockedBy,
          blockedByTasks,
          attachments,
          at,
        }),
        current.proposalPositionFor(runId),
      );
      await this.chats.save(next);
      return next;
    };
    const propose = (current: Chat): Promise<Chat> =>
      this.transaction.inTransaction(() => proposeIn(current));
    const proposed = await propose(chat).catch(async (error: unknown) => {
      if (error instanceof ChatVersionConflictError) {
        return propose(await this.found(chatId));
      }
      throw error;
    });

    return {
      ...ProposalList.answered(proposed.proposals, request.replaces),
      blockedByTasks,
      next: 'The person decides whether to create it, and already sees it in full, so do not repeat it to them.',
    };
  }

  private async found(chatId: ChatId): Promise<Chat> {
    const chat = await this.chats.find(chatId);

    if (!chat) {
      throw new UnknownChatError(chatId.value);
    }

    return chat;
  }
}
