import type { WakeUpPlaceView } from '@agents/application/contracts/wake-up.contract';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { placeOfTasksFrom } from '@work/application/services/place-of-tasks';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import type {
  GoalChange,
  GoalChanged,
} from '@work/domain/events/goal-changed.event';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { TaskOpened } from '@work/domain/events/task-opened.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

const TOLD: Partial<Record<GoalChange, string>> = {
  approved:
    'A person approved this goal. Start its first tasks now, as your plan says.',
  dismissed:
    'A person turned this goal down. Do not start work for it, and do not propose it again unless somebody asks.',
  'terms-approved':
    'A person approved the new terms of this goal. Go on with it.',
  'terms-dismissed':
    'A person turned the new terms of this goal down. Go on within the old ones, or say in one sentence why that is not possible.',
  stopped:
    'A person stopped this goal. Start nothing more for it. Its open tasks go on until a person deletes them.',
  reopened:
    'A person reopened this goal. Check what is missing, change the plan and go on.',
};

// Tells an agent what people decided on its goals, and keeps which tasks are for which goal.
export class FollowGoals {
  constructor(
    private readonly goals: GoalRepository,
    private readonly tasks: Pick<TaskRepository, 'find'>,
    private readonly chats: Pick<ChatRepository, 'find'>,
    private readonly wakeUps: Pick<WakeUpsPort, 'request'>,
  ) {}

  async onChanged(event: GoalChanged): Promise<void> {
    const instruction = TOLD[event.change];

    if (instruction === undefined || event.by === null) {
      return;
    }

    const goal = await this.goals.find(event.goalId);

    if (goal) {
      await this.tell(goal, `${event.change}:${+event.at}`, instruction);
    }
  }

  async onTaskOpened(event: TaskOpened): Promise<void> {
    const task = await this.tasks.find(event.taskId);

    if (task?.goal) {
      await this.goals.noteTask(task.goal, task.id);
    }
  }

  async ofAgent(agent: AgentId): Promise<void> {
    await this.removeEach(await this.goals.ofAgent(agent));
  }

  async ofTeam(team: TeamId): Promise<void> {
    await this.removeEach(await this.goals.ofTeam(team));
  }

  // The agent hears of a completed task as the one that follows it. A deleted one has nobody who follows it.
  async onTaskEnded({ ending, at }: TaskEndingReported): Promise<void> {
    if (ending.state !== 'deleted' || ending.by === null) {
      return;
    }

    const goal = await this.goals.ofTask(ending.task);

    if (goal?.isActive) {
      await this.tell(
        goal,
        `task-deleted:${ending.task.value}:${+at}`,
        `A person deleted its task ${JSON.stringify(ending.title.value)}. Do not start the same task again. Change the plan, and go on with what is left.`,
      );
    }
  }

  private async removeEach(goals: readonly Goal[]): Promise<void> {
    for (const goal of goals) {
      await this.goals.remove(goal);
    }
  }

  private async tell(
    goal: Goal,
    occurrence: string,
    instruction: string,
  ): Promise<void> {
    await this.wakeUps.request({
      agentId: goal.agent,
      place: await this.placeOf(goal),
      cause: {
        kind: 'goal-decided',
        key: `goal:${goal.id.value}:${occurrence}`,
        subject: goal.title.value,
        instruction: `Goal ${goal.id.value}: ${instruction}`,
      },
    });
  }

  private async placeOf(goal: Goal): Promise<WakeUpPlaceView> {
    const chat = await this.chats.find(goal.chatId);

    return (chat && placeOfTasksFrom(chat)) ?? { kind: 'main' };
  }
}
