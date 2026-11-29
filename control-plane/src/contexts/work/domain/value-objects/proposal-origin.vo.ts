import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';

export class ChatProposalOrigin {
  readonly kind = 'chat';

  private constructor(
    readonly chatId: ChatId,
    readonly position: MessagePosition,
  ) {}

  static of(input: {
    chatId: ChatId;
    position: MessagePosition;
  }): ChatProposalOrigin {
    return new ChatProposalOrigin(input.chatId, input.position);
  }

  equals(other: ProposalOrigin): boolean {
    return (
      other.kind === 'chat' &&
      this.chatId.equals(other.chatId) &&
      this.position.equals(other.position)
    );
  }
}

export class TaskProposalOrigin {
  readonly kind = 'task';

  private constructor(
    readonly taskId: TaskId,
    readonly number: number,
  ) {}

  static of(input: { taskId: TaskId; number: number }): TaskProposalOrigin {
    if (!Number.isInteger(input.number) || input.number < 1) {
      throw new InvalidTaskProposalError(
        `a proposal number is a whole number from 1, not ${input.number}`,
      );
    }

    return new TaskProposalOrigin(input.taskId, input.number);
  }

  equals(other: ProposalOrigin): boolean {
    return (
      other.kind === 'task' &&
      this.taskId.equals(other.taskId) &&
      this.number === other.number
    );
  }
}

export type ProposalOrigin = ChatProposalOrigin | TaskProposalOrigin;

export const ProposalOrigin = {
  inChat(input: {
    chatId: ChatId;
    position: MessagePosition;
  }): ChatProposalOrigin {
    return ChatProposalOrigin.of(input);
  },

  byTask(input: { taskId: TaskId; number: number }): TaskProposalOrigin {
    return TaskProposalOrigin.of(input);
  },
};
