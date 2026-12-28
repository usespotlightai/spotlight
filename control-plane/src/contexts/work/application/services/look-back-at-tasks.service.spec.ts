import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { LookBackAtTasks } from '@work/application/services/look-back-at-tasks.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import {
  LINE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskFinished } from '@work/domain/events/task-finished.event';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const MILO = AgentId.of('agent_milo');

const agent = (id: AgentId) => partial<TeamAgent>({ id, teamId: TEAM_ID });

const finished = async (
  over: Partial<Pick<Task, 'callsForALookBack' | 'follower'>> = {},
  agents = [agent(JUNO), agent(MILO)],
) => {
  const request = vi.fn<WakeUpsPort['request']>(async () => 'waiting');
  const id = TaskId.of('task_1');
  const task = partial<Task>({
    id,
    title: TaskTitle.of('Remove the old login'),
    stationId: LINE.completed.id,
    follower: null,
    callsForALookBack: true,
    ...over,
  });

  await new LookBackAtTasks(
    { find: async () => task },
    { findByStation: async () => LINE },
    agentsOf(agents),
    { request },
  ).onFinished(
    new TaskFinished(id, LINE.workspaceId, LINE.completed.id, START),
  );

  return request.mock.calls.map(([each]) => each);
};

describe('LookBackAtTasks', () => {
  it('wakes the oldest agent of the team in its team chat, once for each task', async () => {
    const [asked, ...more] = await finished();

    expect(more).toEqual([]);
    expect(asked).toMatchObject({
      agentId: JUNO,
      place: { kind: 'main' },
      cause: {
        kind: 'team-task-ended',
        key: 'team-task-ended:task_1',
        subject: 'Remove the old login',
      },
    });
    expect(asked.cause.instruction).toContain('open-tasks --task task_1');
  });

  it('wakes the agent that follows the task instead', async () => {
    const [asked] = await finished({
      follower: SpeakingAgent.of({ id: MILO.value, name: 'Milo' }),
    });

    expect(asked.agentId).toEqual(MILO);
  });

  it('wakes the oldest agent when the one that follows the task is gone', async () => {
    const [asked] = await finished(
      { follower: SpeakingAgent.of({ id: MILO.value, name: 'Milo' }) },
      [agent(JUNO)],
    );

    expect(asked.agentId).toEqual(JUNO);
  });

  it('wakes nobody for a task that calls for none', async () => {
    expect(await finished({ callsForALookBack: false })).toEqual([]);
  });

  it('wakes nobody on a team without an agent', async () => {
    expect(await finished({}, [])).toEqual([]);
  });
});
