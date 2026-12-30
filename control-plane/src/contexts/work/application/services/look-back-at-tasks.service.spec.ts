import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { GoalNews } from '@work/application/services/goal-news.service';
import { LookBackAtTasks } from '@work/application/services/look-back-at-tasks.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  LINE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import { approvedGoal } from '@work/domain/aggregates/goals.fake-spec';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskFinished } from '@work/domain/events/task-finished.event';
import { TaskPullRequestClosed } from '@work/domain/events/task-pull-request-closed.event';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const MILO = AgentId.of('agent_milo');

const AT_ONCE: TransactionPort = { inTransaction: (work) => work() };
const CLOCK: ClockPort = { now: () => START, sleep: async () => {} };

const agent = (id: AgentId) => partial<TeamAgent>({ id, teamId: TEAM_ID });

const finished = async (
  over: Partial<
    Pick<
      Task,
      | 'callsForALookBack'
      | 'follower'
      | 'awaitsAMerge'
      | 'completedOn'
      | 'mergedAfterItEnded'
    >
  > = {},
  agents = [agent(JUNO), agent(MILO)],
  event: TaskFinished | TaskPullRequestClosed = new TaskFinished(
    TaskId.of('task_1'),
    LINE.workspaceId,
    LINE.completed.id,
    START,
  ),
  goal: Goal | null = null,
) => {
  const request = vi.fn<WakeUpsPort['request']>(async () => 'waiting');
  const id = TaskId.of('task_1');
  const task = partial<Task>({
    id,
    title: TaskTitle.of('Remove the old login'),
    stationId: LINE.completed.id,
    follower: null,
    awaitsAMerge: false,
    completedOn: () => true,
    mergedAfterItEnded: false,
    goal: goal?.id ?? null,
    callsForALookBack: () => true,
    finishedAt: START,
    ...over,
  });

  await new LookBackAtTasks(
    { find: async () => task },
    { findByStation: async () => LINE },
    agentsOf(agents),
    { request },
    { mainOf: async () => null, save: async () => {} },
    { find: async () => goal },
    new GoalNews(
      {
        find: async () => null,
        mainOf: async () => null,
        save: async () => {},
      },
      { request },
      AT_ONCE,
      CLOCK,
    ),
    AT_ONCE,
    CLOCK,
  ).onFinishedOrMerged(event);

  return request.mock.calls.map(([each]) => each);
};

const refused = async (
  causes: readonly (readonly [key: string, subject: string])[],
  times = 1,
  opened = true,
) => {
  let main = Chat.openMain({
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: START,
    newId: () => 'chat_1',
  });
  const looks = new LookBackAtTasks(
    { find: async () => null },
    { findByStation: async () => null },
    agentsOf([]),
    { request: async () => 'waiting' },
    {
      mainOf: async () => (opened ? main : null),
      save: async (chat) => {
        main = chat;
      },
    },
    { find: async () => null },
    { merged: async () => {} },
    AT_ONCE,
    CLOCK,
  );

  for (let time = 0; time < times; time += 1) {
    await looks.onRefused({
      kind: 'agents.wake-up-refused.v1',
      wakeUpId: 'wake_1',
      agentId: JUNO.value,
      workspaceId: LINE.workspaceId.value,
      teamId: TEAM_ID.value,
      place: { kind: 'main', reference: null },
      because: 'at-ceiling',
      causes: causes.map(([key, subject]) => ({
        kind: key.startsWith('routine') ? 'routine' : 'team-task-ended',
        key,
        subject,
        instruction: null,
        late: false,
        happened: null,
      })),
    });
  }

  return main.messages.flatMap(({ skippedLook }) =>
    skippedLook
      ? [[skippedLook.because, skippedLook.tasks.map((each) => each.id.value)]]
      : [],
  );
};

describe('LookBackAtTasks', () => {
  it('wakes the oldest agent of the team in its team chat, once for each completion', async () => {
    const [asked, ...more] = await finished();

    expect(more).toEqual([]);
    expect(asked).toMatchObject({
      agentId: JUNO,
      place: { kind: 'main' },
      cause: {
        kind: 'team-task-ended',
        key: `team-task-ended:task_1:${START.getTime()}`,
        subject: 'Remove the old login',
      },
    });
    expect(asked.cause.instruction).toContain('open-tasks --task task_1');
  });

  it('wakes the agent of an active goal to go on with it, in a run that may do more', async () => {
    const [asked] = await finished({}, undefined, undefined, approvedGoal());

    expect(asked).toMatchObject({
      agentId: JUNO,
      cause: { kind: 'task-ended', subject: 'Remove the old login' },
    });
    expect(asked.cause.instruction).toContain('start by themselves');

    const [still] = await finished(
      { completedOn: () => false },
      undefined,
      undefined,
      approvedGoal(),
    );
    expect(still.cause.instruction).toContain('It is not at Completed');
    expect(still.cause.key).not.toBe(asked.cause.key);

    const [later] = await finished(
      { mergedAfterItEnded: true },
      undefined,
      undefined,
      approvedGoal(),
    );
    expect(later.cause.key).not.toBe(asked.cause.key);

    expect(
      await finished(
        { awaitsAMerge: true },
        undefined,
        undefined,
        approvedGoal(),
      ),
    ).toEqual([]);

    const [looked] = await finished(
      {},
      undefined,
      undefined,
      approvedGoal().stop(UserId.of('user_1'), START),
    );
    expect(looked.cause.kind).toBe('team-task-ended');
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

  it('looks as well when the pull request is merged after the task was completed, as the same completion', async () => {
    const [completed] = await finished();
    const [merged] = await finished(
      {},
      [agent(JUNO)],
      new TaskPullRequestClosed(
        TaskId.of('task_1'),
        LINE.workspaceId,
        PullRequestUrl.of('https://github.com/acme/app/pull/1'),
      ),
    );

    expect(merged.cause.key).toBe(completed.cause.key);
  });

  it('wakes nobody for a task that calls for none', async () => {
    expect(await finished({ callsForALookBack: () => false })).toEqual([]);
  });

  it('says once in the team chat which tasks a stopped agent did not look at', async () => {
    expect(
      await refused(
        [
          ['team-task-ended:task_1:1', 'Remove the old login'],
          ['team-task-ended:task_2:1', 'Turn off the export'],
        ],
        2,
      ),
    ).toEqual([['at-ceiling', ['task_1', 'task_2']]]);
  });

  it('says nothing where the agent has no team chat', async () => {
    expect(
      await refused([['team-task-ended:task_1:1', 'Remove']], 1, false),
    ).toEqual([]);
  });

  it('says nothing of other work that was refused', async () => {
    expect(await refused([['routine:1:1', 'Weekly check']])).toEqual([]);
  });

  it('wakes nobody on a team without an agent', async () => {
    expect(await finished({}, [])).toEqual([]);
  });
});
