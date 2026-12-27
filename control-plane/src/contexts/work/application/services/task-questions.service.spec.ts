import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { TaskQuestions } from '@work/application/services/task-questions.service';
import {
  LINE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it, vi } from 'vitest';

const JUNO = AgentId.of('agent_juno');

const questionsOf = (
  answer: 'waiting' | 'refused' = 'waiting',
  teamId: TeamId = TEAM_ID,
) => {
  const works = LINE.stations.find((each) => each.harness) ?? LINE.backlog;
  const asked = Task.add({
    line: LINE,
    at: works.id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    startedByAgent: AgentStart.onItsOwn(
      SpeakingAgent.of({ id: JUNO.value, name: 'Juno' }),
    ),
    now: START,
    newId: () => 'task_1',
  }).askedAbout(
    {
      line: LINE,
      body: TaskNoteBody.of('Which table?'),
      at: START,
      voice: Voice.station(),
    },
    null,
  );
  const event = asked
    .pullEvents()
    .find((each) => each instanceof TaskAskedAgent);
  let stored: Task = asked;
  const request = vi.fn<WakeUpsPort['request']>(async () => answer);
  const questions = new TaskQuestions(
    partial<TaskRepository>({
      find: async () => stored,
      save: async (task: Task) => {
        stored = task;
      },
      withAgentAnswerDueBefore: async () => [
        { id: stored.id, workspaceId: stored.workspaceId },
      ],
    }),
    partial<ChatRepository>({ find: async () => null }),
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf([partial<TeamAgent>({ id: JUNO, teamId, name: 'Juno' })]),
    partial<WakeUpsPort>({ request }),
    partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_2') }),
    { inTransaction: (work) => work() },
    { now: () => START, sleep: async () => {} },
  );

  return {
    questions,
    request,
    stored: () => stored,
    asks: async () => {
      if (event instanceof TaskAskedAgent) {
        await questions.onAsked(event);
      }
    },
  };
};

describe('TaskQuestions', () => {
  it('wakes the agent in its team chat with the question', async () => {
    const { asks, request, stored } = questionsOf();

    await asks();

    expect(request.mock.calls[0]?.[0]).toMatchObject({
      agentId: JUNO,
      place: { kind: 'main' },
      cause: { kind: 'task-asked', key: 'task-asked:task_1:0' },
    });
    expect(request.mock.calls[0]?.[0].cause.instruction).toContain(
      'Which table?',
    );
    expect(stored().firstResponder).not.toBeNull();
  });

  it('leaves the question to people when the agent cannot start', async () => {
    const { asks, stored } = questionsOf('refused');

    await asks();

    expect(stored().firstResponder).toBeNull();
    expect(stored().waitsOnAQuestion).toBe(true);
  });

  it('leaves the question to people when its wake-up ends without an answer', async () => {
    const { questions, stored } = questionsOf();

    await questions.wakeUpOver([
      { kind: 'routine', key: 'routine:routine_1:1' },
      { kind: 'task-asked', key: 'task-asked:task_1:4' },
      { kind: 'task-asked' },
    ]);

    expect(stored().firstResponder).not.toBeNull();

    await questions.wakeUpOver([
      { kind: 'task-asked', key: 'task-asked:task_1:0' },
    ]);

    expect(stored().firstResponder).toBeNull();
  });

  it('leaves a question that is overdue to people', async () => {
    const { questions, stored } = questionsOf();

    await questions.leaveOverdue();

    expect(stored().firstResponder).toBeNull();
  });

  it('starts the station again with the answer of the agent', async () => {
    const { questions, stored } = questionsOf();

    await questions.answer(JUNO, stored().id, 'The users table.', false);

    expect(stored().currentRunId).toEqual(RunId.of('run_2'));
    expect(stored().waitsOnAQuestion).toBe(false);
  });

  it('keeps an agent away from the tasks of another team', async () => {
    const { questions, stored } = questionsOf(
      'waiting',
      TeamId.of('team_other'),
    );

    await expect(
      questions.answer(JUNO, stored().id, 'The users table.', false),
    ).rejects.toThrow(/task_1/);
  });
});
