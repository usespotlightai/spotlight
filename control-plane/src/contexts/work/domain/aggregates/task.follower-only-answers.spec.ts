import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import {
  actingAs,
  LINE,
  PEOPLE,
  RANK,
  START,
  TEAM,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const JUNO = SpeakingAgent.of({ id: 'juno', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'milo', name: 'Milo' });

const said = (voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of('Mine.'),
  at: START,
  voice,
});

const added = (
  by: Pick<
    Parameters<typeof Task.add>[0],
    'proposedBy' | 'startedByAgent' | 'ledFromOutside'
  > = { proposedBy: JUNO, ledFromOutside: true },
): Task =>
  Task.add({
    line: LINE,
    at: LINE.backlog.id,
    title: TaskTitle.of('Fix the login'),
    rank: RANK,
    ...by,
    now: START,
    newId: () => 'task_1',
  });

const tagged = (task: Task, agent: SpeakingAgent): Task =>
  task.tagAgents(
    [agent],
    said(Voice.person(PEOPLE.maya)),
    actingAs(PEOPLE.maya),
    TEAM,
  );

describe('Task that text from outside led its agent to propose', () => {
  it('lets the agent that follows it only answer', () => {
    expect(added().followerOnlyAnswers).toBe(true);
  });

  it('limits nobody where no agent follows it, or where the agent started it', () => {
    expect(added({ ledFromOutside: true }).followerOnlyAnswers).toBe(false);
    expect(
      added({ startedByAgent: AgentStart.onItsOwn(JUNO), ledFromOutside: true })
        .followerOnlyAnswers,
    ).toBe(false);
  });

  it('is not handed over by the agent itself', () => {
    expect(() => added().takenOver(said(Voice.agent(JUNO)))).toThrow(
      /a person must tag you on the task/,
    );
  });

  it.each([JUNO, MILO])(
    'keeps its limit when a person tags an agent, until that one takes it over: $name',
    (agent) => {
      const task = tagged(added(), agent);

      expect(task.followerOnlyAnswers).toBe(true);
      expect(task.takenOver(said(Voice.agent(agent)))).toMatchObject({
        follower: agent,
        followerOnlyAnswers: false,
      });
    },
  );

  it('cannot be stored with a limit for nobody', () => {
    expect(() => Task.rehydrate({ ...added(), follower: null })).toThrow(
      InconsistentStateError,
    );
  });
});
