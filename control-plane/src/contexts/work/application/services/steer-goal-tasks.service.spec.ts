import type { TeamAgent } from '@agents/application/ports/agents.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { GoalProgressPort } from '@work/application/ports/goal-progress.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { SteerGoalTasks } from '@work/application/services/steer-goal-tasks.service';
import {
  LINE,
  PEOPLE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import { approvedGoal } from '@work/domain/aggregates/goals.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const JUNO = AgentId.of('agent_juno');

const steeringWith = (goal: Goal, spentDollars = 0) => {
  const task = Task.add({
    line: LINE,
    at: present(LINE.stations.find((each) => each.harness)).id,
    title: TaskTitle.of('Limit the gateway'),
    rank: TaskRank.of('i'),
    startedByAgent: AgentStart.forGoal(
      SpeakingAgent.of({ id: JUNO.value, name: 'Juno' }),
      goal.id,
      PEOPLE.leon,
    ),
    now: START,
    newId: () => 'task_1',
  });
  const save = vi.fn<TaskRepository['save']>(async () => undefined);
  const remove = vi.fn<TaskRepository['remove']>(async () => undefined);

  return {
    task,
    save,
    remove,
    steer: new SteerGoalTasks(
      { findUnchanging: async () => goal },
      partial<GoalProgressPort>({
        of: async () => ({
          tasks: [],
          spentDollars,
          unpricedRuns: 0,
          starting: 0,
        }),
      }),
      partial<TaskRepository>({
        findUnchanging: async () => task,
        save,
        remove,
      }),
      partial<LineMapsPort>({ findByStation: async () => LINE }),
      agentsOf([
        partial<TeamAgent>({ id: JUNO, teamId: TEAM_ID, name: 'Juno' }),
      ]),
      partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_2') }),
      { inTransaction: (work) => work() },
      { now: () => START, sleep: async () => {} },
    ),
  };
};

describe('SteerGoalTasks', () => {
  it('starts the station again with the words of the agent', async () => {
    const { steer, task, save } = steeringWith(approvedGoal());

    await steer.tell(JUNO, task.id, 'Count by key.');

    expect(save.mock.calls[0]?.[0].currentRunId?.value).toBe('run_2');
  });

  it('starts no more work once the budget is used up, yet still cancels', async () => {
    const { steer, task, save, remove } = steeringWith(approvedGoal(), 50);

    await expect(steer.tell(JUNO, task.id, 'Count by key.')).rejects.toThrow(
      'used up its budget',
    );
    expect(save).not.toHaveBeenCalled();

    await steer.cancel(JUNO, task.id);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('leaves the tasks of a stopped goal alone', async () => {
    const { steer, task } = steeringWith(
      approvedGoal().stop(PEOPLE.leon, START),
    );

    await expect(steer.cancel(JUNO, task.id)).rejects.toThrow('not active');
  });

  it('does not know a task of another agent’s goal', async () => {
    const { steer, task } = steeringWith(approvedGoal(AgentId.of('agent_x')));

    await expect(steer.cancel(JUNO, task.id)).rejects.toThrow('not found');
  });
});
