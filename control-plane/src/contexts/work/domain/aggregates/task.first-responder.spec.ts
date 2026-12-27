import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  actingAs,
  LINE,
  PEOPLE,
  START,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { FIRST_RESPONSE_MS } from '@work/domain/value-objects/first-responder.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskOrigin } from '@work/domain/value-objects/task-origin.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' });
const WORKS = LINE.stations.find((each) => each.harness) ?? LINE.backlog;

const taskOf = (startedByAgent: SpeakingAgent | null) => {
  let next = 0;

  return Task.add({
    line: LINE,
    at: WORKS.id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    startedByAgent: startedByAgent && AgentStart.onItsOwn(startedByAgent),
    now: START,
    newId: () => `task_${next++}`,
  });
};

const said = (words: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const lastOf = <T>(items: readonly T[]): T | undefined =>
  itemAt(items, items.length - 1);

const asking = (task: Task) =>
  task.askedAbout(said('Which table?', Voice.station()), null);

describe('Task with an agent that follows it', () => {
  it('asks the agent that started it before it asks people', () => {
    const task = asking(taskOf(JUNO));

    expect(task.openedFrom.agent).toEqual(JUNO);
    expect(task.firstResponder?.is(JUNO.id)).toBe(true);
    expect(task.firstResponder?.until).toEqual(
      new Date(+START + FIRST_RESPONSE_MS),
    );
    expect(
      task.pullEvents().filter((event) => event instanceof TaskAskedAgent),
    ).toHaveLength(1);
  });

  it('asks people at once when no agent follows it', () => {
    expect(asking(taskOf(null)).firstResponder).toBeNull();
  });

  it('goes on with the answer of its agent, in the agent’s own voice', () => {
    const answered = asking(taskOf(JUNO)).answeredByAgent(
      said('The users table.', Voice.agent(JUNO)),
    );

    expect(answered.waitsOnAQuestion).toBe(false);
    expect(answered.firstResponder).toBeNull();
    expect(answered.assignee).toBeNull();
    expect(lastOf(answered.notes)).toMatchObject({
      kind: 'answered',
      isNewsToTheAgent: true,
      voice: { kind: 'agent', agent: JUNO },
    });
  });

  it('takes no answer from an agent that does not follow it, or when it asks nothing', () => {
    const answer = said('The users table.', Voice.agent(MILO));

    expect(() => asking(taskOf(JUNO)).answeredByAgent(answer)).toThrow(
      InvalidTaskTransitionError,
    );
    expect(() =>
      taskOf(JUNO).answeredByAgent(said('Yes', Voice.agent(JUNO))),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('waits for people once its agent passes the question on, with what it found', () => {
    const passed = asking(taskOf(JUNO)).passedToPeople(
      said('I would take the users table.', Voice.agent(JUNO)),
    );

    expect(passed.waitsOnAQuestion).toBe(true);
    expect(passed.firstResponder).toBeNull();
    expect(
      instanceOf(
        TaskAskLeftToPeople,
        passed
          .pullEvents()
          .find((event) => event instanceof TaskAskLeftToPeople),
      ).ask,
    ).toEqual(NotePosition.of(0));
  });

  it('leaves only the question it is told to leave, and only once', () => {
    const task = asking(taskOf(JUNO));

    expect(task.leftToPeople(NotePosition.of(7), START)).toBe(task);

    const left = task.leftToPeople(NotePosition.of(0), START);

    expect(left.firstResponder).toBeNull();
    expect(left.leftToPeople(null, START)).toBe(left);
  });

  it('lets a person answer first', () => {
    const task = asking(taskOf(JUNO));
    const from = task.openConversation?.from ?? NotePosition.of(0);
    const answered = task.answerAs(
      actingAs(PEOPLE.maya),
      from,
      said('The accounts table.', Voice.person(PEOPLE.maya)),
    );

    expect(answered.firstResponder).toBeNull();
    expect(answered.waitsOnAQuestion).toBe(false);
  });

  it('gives an agent the question that is open when a person hands the task over', () => {
    const handed = asking(taskOf(null)).handedTo(MILO, START);

    expect(handed.follower).toEqual(MILO);
    expect(handed.firstResponder?.is(MILO.id)).toBe(true);
    expect(handed.openedFrom.kind).toBe('person');
  });

  it('remembers in its origin which agent started it', () => {
    const origin = TaskOrigin.agent(
      SpeakingAgent.of({ id: 'agent_1', name: 'Ops: nights' }),
      true,
    );

    expect(TaskOrigin.decode(origin.encoded).isAgentsOwn).toBe(true);
    expect(TaskOrigin.decode(origin.encoded).agent).toEqual(
      SpeakingAgent.of({ id: 'agent_1', name: 'Ops: nights' }),
    );
    expect(origin.agent?.id).toEqual(AgentId.of('agent_1'));
    expect(WorkspaceId.of('ws_1').equals(taskOf(JUNO).workspaceId)).toBe(true);
  });
});
