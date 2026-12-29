import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('juno');

const questionAt = (ask: number) =>
  TaskQuestion.of(TaskId.of('task_1'), NotePosition.of(ask));

describe('ChatScope', () => {
  it('tells threads apart by what they are about', () => {
    const different = [
      ChatScope.thread(JUNO),
      ChatScope.thread(JUNO, MessagePosition.of(1)),
      ChatScope.threadFor(JUNO, questionAt(1)),
      ChatScope.threadFor(JUNO, questionAt(2)),
    ];

    for (const [at, one] of different.entries()) {
      expect(different.map((other) => one.equals(other))).toEqual(
        different.map((_, place) => place === at),
      );
    }
  });

  it.each(['private', 'main'] as const)(
    'refuses a question in a %s chat',
    (kind) => {
      expect(() =>
        ChatScope.rehydrate(kind, JUNO, null, questionAt(1)),
      ).toThrow('is for a question but is no thread of its own');
    },
  );

  it('refuses a thread that is about both a message and a question', () => {
    expect(() =>
      ChatScope.rehydrate('thread', JUNO, MessagePosition.of(1), questionAt(1)),
    ).toThrow('is for a question but is no thread of its own');
  });
});
