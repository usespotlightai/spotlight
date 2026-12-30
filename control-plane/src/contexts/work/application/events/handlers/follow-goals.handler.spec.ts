import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { FollowGoals } from '@work/application/events/handlers/follow-goals.handler';
import { GoalNews } from '@work/application/services/goal-news.service';
import {
  LINE,
  PEOPLE,
  START,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import {
  approvedGoal,
  GOAL_TERMS,
  proposedGoal,
} from '@work/domain/aggregates/goals.fake-spec';
import { GoalChanged } from '@work/domain/events/goal-changed.event';
import { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const following = (goal: Goal) => {
  const request = vi.fn<WakeUpsPort['request']>(async () => 'waiting');

  return {
    request,
    follow: new FollowGoals(
      partial<GoalRepository>({
        find: async () => goal,
        ofTask: async () => goal,
      }),
      new GoalNews(
        partial<ChatRepository>({ find: async () => null }),
        partial<WakeUpsPort>({ request }),
        { inTransaction: (work) => work() },
        { now: () => START, sleep: async () => {} },
      ),
    ),
  };
};

const changeIn = (goal: Goal): GoalChanged => {
  const event = goal.pullEvents().find((each) => each instanceof GoalChanged);

  if (!event) {
    throw new Error('the goal did not change');
  }

  return event;
};

const deletedBy = (by: UserId | null) =>
  new TaskEndingReported(
    TaskId.of('task_1'),
    LINE.workspaceId,
    ChatId.of('chat_1'),
    TaskEnding.of({
      task: TaskId.of('task_1'),
      title: TaskTitle.of('Limit the gateway'),
      state: 'deleted',
      pullRequests: [],
      by,
    }),
    START,
  );

describe('FollowGoals', () => {
  it('wakes the agent once a person approved its goal', async () => {
    const goal = proposedGoal().approve(GOAL_TERMS, PEOPLE.leon, START);
    const { follow, request } = following(goal);

    await follow.onChanged(changeIn(goal));

    expect(request.mock.calls[0]?.[0]).toMatchObject({
      agentId: goal.agent,
      place: { kind: 'main' },
      cause: { kind: 'goal-decided' },
    });
  });

  it('does not wake the agent for what it did itself', async () => {
    const goal = approvedGoal().achieve(
      GOAL_TERMS.doneWhen,
      { openTasks: 0, awaitingMerge: 0 },
      START,
    );
    const { follow, request } = following(goal);

    await follow.onChanged(changeIn(goal));

    expect(request).not.toHaveBeenCalled();
  });

  it('tells the agent when a person deletes a task of its goal, not when it cancels one', async () => {
    const { follow, request } = following(approvedGoal());

    await follow.onTaskEnded(deletedBy(null));
    expect(request).not.toHaveBeenCalled();

    await follow.onTaskEnded(deletedBy(PEOPLE.maya));
    expect(request).toHaveBeenCalledTimes(1);
  });
});
