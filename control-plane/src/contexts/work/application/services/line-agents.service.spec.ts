import type { TeamAgent } from '@agents/application/ports/agents.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { LineAgents } from '@work/application/services/line-agents.service';
import {
  LINE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const MILO = SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' });

const looksAfter = async (
  defaultAgent: string | null,
  startedBy: SpeakingAgent | null = null,
) => {
  const line = LineMap.of({ ...LINE, defaultAgent });
  const ofTeam = vi.fn(async () => [
    partial<TeamAgent>({
      id: AgentId.of('agent_juno'),
      teamId: TEAM_ID,
      key: 'juno',
      name: 'Juno',
    }),
  ]);
  const task = Task.add({
    line,
    at: line.backlog.id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    startedByAgent: startedBy && AgentStart.onItsOwn(startedBy),
    now: START,
    newId: () => 'task_1',
  });

  return {
    task,
    ofTeam,
    looked: await new LineAgents({ ofTeam }).lookAfter(task, line),
  };
};

describe('LineAgents', () => {
  it('gives a new task to the agent that its line names', async () => {
    const { looked } = await looksAfter('juno');

    expect(looked.follower?.name).toBe('Juno');
    expect(looked.isFollowedForLine).toBe(true);
    expect(looked.ownAgent).toBeNull();
  });

  it('leaves a task to people, and reads no agents, when its line names none', async () => {
    const { looked, ofTeam, task } = await looksAfter(null);

    expect(looked).toBe(task);
    expect(ofTeam).not.toHaveBeenCalled();
  });

  it('leaves a task to people when the team does not have the agent', async () => {
    const { looked, task } = await looksAfter('gone');

    expect(looked).toBe(task);
  });

  it('leaves a task with the agent that started it', async () => {
    const { looked, task } = await looksAfter('juno', MILO);

    expect(looked).toBe(task);
    expect(looked.ownAgent).toEqual(MILO);
  });
});
