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
      ChatScope.threadInTeam(JUNO),
      ChatScope.threadFor(JUNO, questionAt(1)),
      ChatScope.threadFor(JUNO, questionAt(2)),
    ];

    for (const [at, one] of different.entries()) {
      expect(different.map((other) => one.equals(other))).toEqual(
        different.map((_, place) => place === at),
      );
    }
  });

  it.each([
    [
      'a private chat',
      ChatScope.private(JUNO),
      false,
      false,
      true,
      false,
      false,
    ],
    ['the main chat', ChatScope.main(JUNO), false, false, true, false, true],
    [
      'a thread that a person started',
      ChatScope.thread(JUNO, MessagePosition.of(0)),
      true,
      true,
      true,
      false,
      false,
    ],
    [
      'a thread that a person started in the team',
      ChatScope.threadInTeam(JUNO),
      false,
      true,
      true,
      false,
      false,
    ],
    [
      'a thread about something outside',
      ChatScope.thread(JUNO),
      false,
      false,
      false,
      false,
      false,
    ],
    [
      'a thread for a question',
      ChatScope.threadFor(JUNO, questionAt(1)),
      false,
      true,
      true,
      true,
      true,
    ],
  ])(
    'knows what %s shares with the main chat',
    (_name, scope, continues, shares, stays, standsIn, acts) => {
      expect([
        scope.continuesMain,
        scope.sharesWithMain,
        scope.staysInTeam,
        scope.standsInForMain,
        scope.actsAsMain,
      ]).toEqual([continues, shares, stays, standsIn, acts]);
    },
  );

  it.each([
    ['a private chat', ChatScope.private(JUNO), true],
    ['the main chat', ChatScope.main(JUNO), false],
    [
      'a thread that a person started',
      ChatScope.thread(JUNO, MessagePosition.of(0)),
      true,
    ],
    [
      'a thread that a person started in the team',
      ChatScope.threadInTeam(JUNO),
      true,
    ],
    ['a thread about something outside', ChatScope.thread(JUNO), false],
    [
      'a thread for a question',
      ChatScope.threadFor(JUNO, questionAt(1)),
      false,
    ],
  ])(
    'knows whether the agent hears of its tasks in %s',
    (_name, scope, hears) => {
      expect(scope.hearsOfItsTasks).toBe(hears);
    },
  );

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

  it.each([
    ['private', null, null],
    ['main', null, null],
    ['thread', MessagePosition.of(1), null],
    ['thread', null, questionAt(1)],
  ] as const)(
    'refuses that a person started it in the team where it is a %s about something else',
    (kind, from, question) => {
      expect(() =>
        ChatScope.rehydrate(kind, JUNO, from, question, true),
      ).toThrow('was started in the team but is about something else');
    },
  );
});
