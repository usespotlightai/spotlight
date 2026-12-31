import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TaskReaderPort } from '@work/application/ports/task-reader.port';
import { FollowedTasks } from '@work/application/services/followed-tasks.service';
import {
  LINE,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const followed = (count: number, forLine: boolean) => ({
  openOf: async () =>
    Array.from({ length: count }, (_, at) => ({
      id: TaskId.of(`task_${at}`),
      forLine,
      asksItsAgent: at === count - 1,
    })),
});

const readingFrom = (tasks: ReturnType<typeof followed>) => {
  const onBoard = vi.fn<TaskReaderPort['onBoard']>(async (_, only) =>
    (only ?? []).map((each) =>
      partial<Awaited<ReturnType<TaskReaderPort['onBoard']>>[number]>({
        id: each.value,
        title: 'Fix the login',
        stationId: LINE.backlog.id.value,
        awaitingReview: null,
        hold: null,
        runNotStarted: null,
        blocked: false,
        running: true,
        pullRequests: [],
      }),
    ),
  );

  const warn = vi.fn();
  const service = new FollowedTasks(
    tasks,
    { onBoard },
    { ofTeam: async () => [LINE] },
    { inSavepoint: (work) => work() },
    partial<LoggerPort>({ warn }),
  );

  return {
    onBoard,
    warn,
    overview: () => service.overviewFor(AgentId.of('agent_juno'), TEAM_ID),
    toBrief: () => service.overviewToBrief(AgentId.of('agent_juno'), TEAM_ID),
  };
};

describe('FollowedTasks', () => {
  it('reads at most 30 tasks, those that ask the agent first, and counts the others', async () => {
    const { onBoard, overview } = readingFrom(followed(40, true));
    const found = await overview();

    expect(found?.tasks).toHaveLength(30);
    expect(found?.tasks[0]).toMatchObject({ id: 'task_39', state: 'asks-you' });
    expect(found?.tasks[1]?.id).toBe('task_0');
    expect(found?.more).toBe(10);
    expect(onBoard.mock.calls[0]?.[1]).toHaveLength(30);
  });

  it('briefs an agent without them when they cannot be read', async () => {
    const { onBoard, warn, toBrief } = readingFrom(followed(1, true));

    expect(await toBrief()).toMatchObject({ more: 0 });

    onBoard.mockRejectedValue(new Error('unreadable'));

    expect(await toBrief()).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('reads no board for an agent that is no default agent', async () => {
    const { onBoard, overview } = readingFrom(followed(3, false));

    expect(await overview()).toBeNull();
    expect(onBoard).not.toHaveBeenCalled();
  });
});
