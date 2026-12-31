import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  actingAs,
  askingApproval,
  LINE,
  opened,
  openFrom,
  PEOPLE,
  START,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Lessons } from '@work/domain/services/lessons';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const RUN = RunId.of('run_1');

const chatOf = (over: {
  scope?: ChatScope;
  runs?: boolean;
  outside?: boolean;
}): Chat =>
  partial<Chat>({
    scope: over.scope ?? ChatScope.main(JUNO),
    hasCurrentRun: () => over.runs ?? true,
    followsTextFromOutside: over.outside ?? false,
  });

describe('Lessons', () => {
  it('lets the run of a named agent propose in its chats', () => {
    expect(Lessons.refusalIn(chatOf({}), RUN)).toBeNull();
    expect(
      Lessons.refusalIn(chatOf({ scope: ChatScope.private(JUNO) }), RUN),
    ).toBeNull();
  });

  it('says why another run may not', () => {
    expect(
      Lessons.refusalIn(
        chatOf({
          scope: partial<ChatScope>({ agent: JUNO, staysInTeam: false }),
        }),
        RUN,
      ),
    ).toBe('with-people-from-outside');
    expect(Lessons.refusalIn(chatOf({ runs: false }), RUN)).toBe(
      'not-in-an-agents-chat',
    );
    expect(Lessons.refusalIn(chatOf({ outside: true }), RUN)).toBe(
      'follows-text-from-outside',
    );
  });

  it('takes no decision on an approval for something to learn', () => {
    const asks = askingApproval(
      opened('implementation').assignRun(RUN, LINE),
      RUN,
      PEOPLE.leon,
      START,
    );
    const decided = asks.answerAs(
      actingAs(PEOPLE.leon),
      openFrom(asks),
      {
        line: LINE,
        body: TaskNoteBody.of('Yes, always.'),
        at: START,
        voice: Voice.person(PEOPLE.leon),
      },
      'approved',
    );

    expect(
      Lessons.teaches(
        decided.notes,
        NotePosition.of(decided.notes.length - 1),
        JUNO,
      ),
    ).toBe(false);
  });
});
