import type {
  RequestedWakeUp,
  WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { GoalNews } from '@work/application/services/goal-news.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  LINE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { approvedGoal } from '@work/domain/aggregates/goals.fake-spec';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const merging = async (answer: RequestedWakeUp) => {
  const goal = approvedGoal();
  let main = Chat.openMain({
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent: goal.agent,
    title: ChatTitle.of('Juno'),
    now: START,
    newId: () => 'chat_1',
  });
  const news = new GoalNews(
    {
      find: async () => null,
      mainOf: async () => main,
      save: async (chat) => {
        main = chat;
      },
    },
    partial<WakeUpsPort>({ request: async () => answer }),
    { inTransaction: (work) => work() },
    { now: () => START, sleep: async () => {} },
  );
  const task = partial<Task>({
    id: TaskId.of('task_1'),
    title: TaskTitle.of('Limit the gateway'),
    mergedAfterItEnded: false,
  });

  await news.merged(goal, task, START, true);
  await news.merged(goal, task, START, true);

  return main.messages.filter((each) => each.body.value.includes('is merged'));
};

describe('GoalNews', () => {
  it('leaves a merge in the chat when its agent may not start, so that it goes on later', async () => {
    const told = await merging({ refused: 'paused' });

    expect(told).toHaveLength(1);
    expect(told[0]?.isNewsToAgent).toBe(true);
    expect(await merging('waiting')).toEqual([]);
  });
});
