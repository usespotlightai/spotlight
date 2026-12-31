import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { DispatchedRun } from '@work/application/ports/dispatched-runs.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { TaskLessons } from '@work/application/services/task-lessons.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  actingAs,
  LINE,
  RANK,
  stationAt,
  openFrom,
  PEOPLE,
  START,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const RUN = RunId.of('run_1');
const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });

const said = (words: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const answered = (led: Partial<Parameters<typeof Task.add>[0]>) => {
  const passedOn = Task.add({
    line: LINE,
    at: present(stationAt('implementation')).id,
    title: TaskTitle.of('Fix the login'),
    rank: RANK,
    ...led,
    now: START,
    newId: () => 'task_1',
  })
    .askedAbout(said('Which table?', Voice.station()), null)
    .passedToPeople(said('I do not know.', Voice.agent(JUNO)));

  return passedOn.answerAs(
    actingAs(PEOPLE.maya),
    openFrom(passedOn),
    said('The accounts table.', Voice.person(PEOPLE.maya)),
  );
};
const TASK = answered({ startedByAgent: AgentStart.onItsOwn(JUNO) });
const REFERENCE = `${TASK.id.value}:${TASK.notes.length - 1}`;

const lessonFor = ({
  agent = 'agent_juno',
  team = LINE.teamId,
  chat = true,
  task = TASK,
}: {
  readonly agent?: string;
  readonly team?: TeamId;
  readonly chat?: boolean;
  readonly task?: Task;
} = {}) =>
  new TaskLessons(
    partial({
      of: async () =>
        partial<DispatchedRun>({
          for: chat
            ? partial<DispatchedRun['for']>({
                kind: 'chat',
                chatId: ChatId.of('chat_1'),
              })
            : partial<DispatchedRun['for']>({ kind: 'task' }),
        }),
    }),
    partial<ChatRepository>({
      find: async () =>
        partial<Chat>({
          scope: ChatScope.main(AgentId.of(agent)),
          hasCurrentRun: () => true,
          followsTextFromOutside: false,
          hasWokenFromOutside: false,
          isOf: (other) => other.equals(team),
        }),
    }),
    partial<TaskRepository>({
      find: async (id) => (id.equals(task.id) ? task : null),
    }),
    partial<LineMapsPort>({ findByStation: async () => LINE }),
  ).taughtTo(RUN, REFERENCE);

describe('TaskLessons', () => {
  it('teaches the agent that had the question', async () => {
    expect(await lessonFor()).toMatchObject({
      kind: 'taught',
      note: TASK.notes.length - 1,
    });
  });

  it('teaches no other agent', async () => {
    expect(await lessonFor({ agent: 'agent_milo' })).toEqual({
      kind: 'refused',
      why: 'teaches-nothing',
    });
  });

  it('does not say that a task of another team exists', async () => {
    expect(await lessonFor({ team: TeamId.of('team_other') })).toBeNull();
  });

  it('teaches nothing on a task that text from outside led to', async () => {
    const task = answered({ proposedBy: { agent: JUNO, fromOutside: true } });

    expect(await lessonFor({ task })).toEqual({
      kind: 'refused',
      why: 'task-from-outside',
    });
  });

  it('teaches nothing to the run of a task', async () => {
    expect(await lessonFor({ chat: false })).toEqual({
      kind: 'refused',
      why: 'not-in-an-agents-chat',
    });
  });
});
