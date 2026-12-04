import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-30T23:15:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');

const LINE = partial<LineMap>({});

const waitingOn = (id: string, station: string, ...numbers: number[]): Task =>
  partial<Task>({
    id: TaskId.of(id),
    workspaceId: WORKSPACE,
    stationId: StationId.of(station),
    pullRequestsAwaitedSince: (_before: Date, line: LineMap) =>
      line === LINE
        ? numbers.map((each) =>
            PullRequestUrl.of(`https://github.com/acme/api/pull/${each}`),
          )
        : [],
  });

const linesOf = (...stations: string[]) => {
  const findByStation = vi.fn(async (station: StationId) =>
    stations.includes(station.value) ? LINE : null,
  );

  return { lines: partial<LineMapsPort>({ findByStation }), findByStation };
};

describe('ReconcileTaskPullRequests', () => {
  it('asks about pull requests opened over ten minutes ago, reads each line once, and goes on past one GitHub fails on or a task whose line is gone', async () => {
    const waitingOnPullRequestsOpenedBefore = vi.fn(async () => [
      waitingOn('task_1', 'review', 65, 66),
      waitingOn('task_2', 'review', 73),
      waitingOn('task_3', 'gone', 80),
      waitingOn('task_4', 'gone', 81),
    ]);
    const { lines, findByStation } = linesOf('review');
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
      lines,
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
    expect(findByStation).toHaveBeenCalledTimes(2);
    expect(findByStation).toHaveBeenCalledWith(StationId.of('review'));
    // One warning for the failed pull request, and one for the station whose line is gone, not one per task.
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});
