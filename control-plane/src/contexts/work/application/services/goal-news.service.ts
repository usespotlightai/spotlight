import type { WakeUpPlaceView } from '@agents/application/contracts/wake-up.contract';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { placeOfTasksFrom } from '@work/application/services/place-of-tasks';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';

// Wakes the agent of a goal where it works on it.
export class GoalNews {
  constructor(
    private readonly chats: Pick<ChatRepository, 'find' | 'mainOf' | 'save'>,
    private readonly wakeUps: Pick<WakeUpsPort, 'request'>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  // The occurrence is told once.
  async decided(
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

  // Completed is whether it is at Completed, where the tasks that wait for it start.
  async merged(
    goal: Goal,
    task: Task,
    finishedAt: Date,
    completed: boolean,
  ): Promise<void> {
    const ended = `task-ended:${task.id.value}:${+finishedAt}`;
    const instruction = [
      `Goal ${goal.id.value}: its task ${task.id.value} is merged.`,
      completed
        ? 'Tasks that waited only for it start by themselves.'
        : 'It is not at Completed, and tasks that wait for it start only then. If any do, ask a person in one sentence to move it there.',
      'Check what it did against what done means, and whether it already covers a part of the open tasks. Then go on with the goal.',
    ].join(' ');

    const answer = await this.wakeUps.request({
      agentId: goal.agent,
      place: await this.placeOf(goal),
      cause: {
        kind: 'task-ended',
        // The merge can complete the task. Then the agent hears of its ending at the same time, and needs only one of both.
        key: completed && !task.mergedAfterItEnded ? ended : `${ended}:merged`,
        subject: task.title.value,
        instruction,
      },
    });

    if (answer !== 'waiting' && answer.refused !== 'gone') {
      await this.missed(goal, ChatMessageBody.of(instruction));
    }
  }

  // It is paused or near its ceiling, and reads this once it may go on.
  private async missed(goal: Goal, news: ChatMessageBody): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const own = await this.chats.find(goal.chatId);
      // Where it would have woken up. A question's thread hears of nothing but its question.
      const chat =
        own && placeOfTasksFrom(own)
          ? own
          : await this.chats.mainOf(goal.agent);
      const told = chat?.missedNews(news, this.clock.now());

      if (told && told !== chat) {
        await this.chats.save(told);
      }
    });
  }

  private async placeOf(goal: Goal): Promise<WakeUpPlaceView> {
    const chat = await this.chats.find(goal.chatId);

    return (chat && placeOfTasksFrom(chat)) ?? { kind: 'main' };
  }
}
