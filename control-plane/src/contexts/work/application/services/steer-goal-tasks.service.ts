import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { GoalProgressPort } from '@work/application/ports/goal-progress.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

// How a named agent keeps the tasks of its goal on course.
export class SteerGoalTasks {
  constructor(
    private readonly goals: Pick<GoalRepository, 'findUnchanging'>,
    private readonly progress: Pick<GoalProgressPort, 'of'>,
    private readonly tasks: Pick<
      TaskRepository,
      'findUnchanging' | 'save' | 'remove'
    >,
    private readonly lines: Pick<LineMapsPort, 'findByStation'>,
    private readonly agents: Pick<AgentsPort, 'find'>,
    private readonly dispatch: TaskDispatching,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async tell(agentId: AgentId, taskId: TaskId, words: string): Promise<void> {
    const agent = await this.agents.find(agentId);

    if (!agent) {
      throw new InconsistentStateError('agent', 'steers a task yet is gone');
    }

    await this.steering(agentId, taskId, async (goal, task, line) => {
      const { spentDollars } = await this.progress.of(goal.id);

      goal.assertPaysForMore(spentDollars);

      const told = task.steeredByAgent(goal.id, {
        line,
        body: TaskNoteBody.fromInput(words, []),
        at: this.clock.now(),
        voice: Voice.agent(
          SpeakingAgent.of({ id: agent.id.value, name: agent.name }),
        ),
      });

      await this.tasks.save(await handedToRun(this.dispatch, told, line));
    });
  }

  async cancel(agentId: AgentId, taskId: TaskId): Promise<void> {
    await this.steering(agentId, taskId, async (goal, task, line) => {
      goal.assertGoesOn();

      await this.tasks.remove(
        task.cancelledByAgent(goal.id, line, this.clock.now()),
      );
    });
  }

  // A task that is for no goal of this agent is as unknown to it as one that does not exist.
  private async steering(
    agentId: AgentId,
    taskId: TaskId,
    steer: (goal: Goal, task: Task, line: LineMap) => Promise<void>,
  ): Promise<void> {
    await this.transaction.inTransaction(async () => {
      // The task before its goal, as where a task that waits for it is created.
      const task = await this.tasks.findUnchanging(taskId);
      const goal = task?.goal
        ? await this.goals.findUnchanging(task.goal)
        : null;
      const line = task ? await this.lines.findByStation(task.stationId) : null;

      if (!task || !line || !goal?.agent.equals(agentId)) {
        throw new UnknownTaskError(taskId.value);
      }

      await steer(goal, task, line);
    });
  }
}
