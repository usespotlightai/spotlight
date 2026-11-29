import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { describe, expect, it } from 'vitest';

describe('ProposalOrigin', () => {
  it('names a proposal of a task by a number from 1', () => {
    expect(() =>
      ProposalOrigin.byTask({ taskId: TaskId.of('task_1'), number: 0 }),
    ).toThrow(InvalidTaskProposalError);
  });

  it('is equal only to the same proposal in the same place', () => {
    const byTask = ProposalOrigin.byTask({
      taskId: TaskId.of('task_1'),
      number: 1,
    });
    const inChat = ProposalOrigin.inChat({
      chatId: ChatId.of('chat_1'),
      position: MessagePosition.of(1),
    });

    expect(
      byTask.equals(
        ProposalOrigin.byTask({ taskId: TaskId.of('task_1'), number: 1 }),
      ),
    ).toBe(true);
    expect(
      byTask.equals(
        ProposalOrigin.byTask({ taskId: TaskId.of('task_1'), number: 2 }),
      ),
    ).toBe(false);
    expect(byTask.equals(inChat)).toBe(false);
    expect(inChat.equals(byTask)).toBe(false);
  });
});
