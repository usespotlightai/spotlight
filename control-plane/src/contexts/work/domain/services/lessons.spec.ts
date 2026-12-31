import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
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
  RANK,
  stationAt,
  START,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { Lessons } from '@work/domain/services/lessons';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const RUN = RunId.of('run_1');
const SPEAKING = SpeakingAgent.of({ id: JUNO.value, name: 'Juno' });
const FILES = ['report.pdf', 'final report.pdf'].map((name, at) =>
  Attachment.of({
    id: `file_${at}`,
    name,
    contentType: 'application/pdf',
    size: 4096,
  }),
);

const said = (words: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const chatOf = (over: {
  scope?: ChatScope;
  runs?: boolean;
  outside?: boolean;
  woken?: boolean;
}): Chat =>
  partial<Chat>({
    scope: over.scope ?? ChatScope.main(JUNO),
    hasCurrentRun: () => over.runs ?? true,
    followsTextFromOutside: over.outside ?? false,
    hasWokenFromOutside: over.woken ?? false,
  });

describe('Lessons', () => {
  it('lets the run of a named agent propose in its main chat', () => {
    expect(Lessons.refusalIn(chatOf({}), RUN)).toBeNull();
  });

  it('keeps a private chat private', () => {
    expect(
      Lessons.refusalIn(chatOf({ scope: ChatScope.private(JUNO) }), RUN),
    ).toBe('in-a-private-chat');
  });

  it('proposes nothing in a chat that text from outside woke, also after a person wrote there', () => {
    const woken = chatOf({ woken: true });

    expect(woken.followsTextFromOutside).toBe(false);
    expect(Lessons.refusalIn(woken, RUN)).toBe('follows-text-from-outside');
    expect(Lessons.refusalOf(woken)).toBe('follows-text-from-outside');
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

  it('takes no answer that is only a file', () => {
    const asks = Task.add({
      line: LINE,
      at: present(stationAt('implementation')).id,
      title: TaskTitle.of('Fix the login'),
      rank: RANK,
      startedByAgent: AgentStart.onItsOwn(SPEAKING),
      now: START,
      newId: () => 'task_1',
    })
      .askedAbout(said('Which table?', Voice.station()), null)
      .passedToPeople(said('I do not know.', Voice.agent(SPEAKING)));
    const teaches = (words: string) => {
      const answered = asks.answerAs(actingAs(PEOPLE.maya), openFrom(asks), {
        ...said('x', Voice.person(PEOPLE.maya)),
        body: TaskNoteBody.fromInput(words, FILES),
        attachments: FILES,
      });

      return Lessons.teaches(
        answered,
        NotePosition.of(answered.notes.length - 1),
        JUNO,
      );
    };

    expect(teaches('')).toBe(false);
    expect(teaches('The accounts table, see the report.')).toBe(true);
  });

  it('takes nothing on a task that text from outside led to, until a person hands it over', () => {
    const answered = (task: Task) => {
      const asks = task
        .askedAbout(said('Which table?', Voice.station()), null)
        .passedToPeople(said('I do not know.', Voice.agent(SPEAKING)));

      return asks.answerAs(
        actingAs(PEOPLE.maya),
        openFrom(asks),
        said('The accounts table.', Voice.person(PEOPLE.maya)),
      );
    };
    const marked = Task.add({
      line: LINE,
      at: present(stationAt('implementation')).id,
      title: TaskTitle.of('Fix the login'),
      rank: RANK,
      proposedBy: { agent: SPEAKING, fromOutside: true },
      now: START,
      newId: () => 'task_1',
    });
    const teaches = (task: Task) =>
      Lessons.teaches(task, NotePosition.of(task.notes.length - 1), JUNO);

    expect(teaches(answered(marked))).toBe(false);
    expect(teaches(answered(marked.handedTo(SPEAKING, START)))).toBe(true);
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
      Lessons.teaches(decided, NotePosition.of(decided.notes.length - 1), JUNO),
    ).toBe(false);
  });
});
