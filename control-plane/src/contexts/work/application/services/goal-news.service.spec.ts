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
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const merging = async (
  answer: RequestedWakeUp,
  question: TaskQuestion | null = null,
) => {
  const goal = approvedGoal();
  const asked =
    question &&
    Chat.openThread({
      workspaceId: LINE.workspaceId,
      teamId: TEAM_ID,
      agent: goal.agent,
      question,
      title: ChatTitle.of('Which limit?'),
      now: START,
      id: ChatId.of('chat_2'),
    });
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
      find: async () => asked,
      mainOf: async () => main,
      save: async (chat) => {
        main = chat.scope.kind === 'main' ? chat : main;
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

  it('leaves it in the main chat for a goal from the thread of a question, which hears only of that question', async () => {
    const question = TaskQuestion.of(TaskId.of('task_2'), NotePosition.of(3));

    expect(await merging({ refused: 'paused' }, question)).toHaveLength(1);
  });
});
