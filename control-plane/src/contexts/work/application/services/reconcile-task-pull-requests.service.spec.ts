import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-30T23:15:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');

const waitingOn = (id: string, ...numbers: number[]): Task =>
  partial<Task>({
    id: TaskId.of(id),
    workspaceId: WORKSPACE,
    pullRequestsAwaitedSince: () =>
      numbers.map((each) =>
        PullRequestUrl.of(`https://github.com/acme/api/pull/${each}`),
      ),
  });

describe('ReconcileTaskPullRequests', () => {
  it('asks about pull requests opened over ten minutes ago, and goes on past one GitHub fails on', async () => {
    const waitingOnPullRequestsOpenedBefore = vi.fn(async () => [
      waitingOn('task_1', 65, 66),
      waitingOn('task_2', 73),
    ]);
    const reconcile = vi.fn(
      async (_workspace: WorkspaceId, url: PullRequestUrl) => {
        if (url.number === 65) {
          throw new Error('GitHub sent no answer');
        }

        return url.number === 66;
      },
    );
    const logger = partial<LoggerPort>({ warn: vi.fn() });

    const applied = await new ReconcileTaskPullRequests(
      partial<TaskRepository>({ waitingOnPullRequestsOpenedBefore }),
      { reconcile },
      partial<ClockPort>({ now: () => NOW }),
      logger,
    ).reconcile();

    expect(applied).toBe(1);
    expect(waitingOnPullRequestsOpenedBefore).toHaveBeenCalledWith(
      new Date('2026-11-30T23:05:00.000Z'),
      100,
    );
    expect(reconcile).toHaveBeenCalledTimes(3);
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
