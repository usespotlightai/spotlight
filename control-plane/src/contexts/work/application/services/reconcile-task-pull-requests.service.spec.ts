import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Branch } from '@work/domain/value-objects/branch.vo';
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

const API = Repository.of('acme/api');

const INLINE: TransactionPort = { inTransaction: async (work) => work() };

const pushedTo = (id: string, ...repositories: Repository[]): Task =>
  partial<Task>({
    id: TaskId.of(id),
    workspaceId: WORKSPACE,
    stationId: StationId.of('review'),
    branch: Branch.of(`spotlight/${id}`),
    branchPushesAwaitingPullRequest: (
      _window: { since: Date; before: Date },
      line: LineMap,
    ) => (line === LINE ? repositories : []),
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
      partial<TaskRepository>({
        waitingOnPullRequestsOpenedBefore,
        pushedWithoutPullRequestBetween: async () => [],
      }),
      lines,
      { reconcile, newestFromBranch: vi.fn() },
      INLINE,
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

  it('asks GitHub for the pull request from each branch pushed in the last three days with none known, has the task take it, then reconciles it', async () => {
    const found = PullRequestUrl.of('https://github.com/acme/api/pull/90');
    const pushedWithoutPullRequestBetween = vi.fn(async () => [
      pushedTo('task_5', API),
      pushedTo('task_6'),
      pushedTo('task_7', API),
    ]);
    const newestFromBranch = vi.fn(
      async (
        _workspace: WorkspaceId,
        _repository: Repository,
        branch: string,
      ) => (branch === 'spotlight/task_5' ? found : null),
    );
    const took = partial<Task>({});
    const recordFoundBranchPullRequest = vi.fn(() => took);
    const save = vi.fn(async () => {});
    const order: string[] = [];
    const reconcile = vi.fn(async () => {
      order.push('reconcile');
      return true;
    });
    save.mockImplementation(async () => {
      order.push('take');
    });

    const applied = await new ReconcileTaskPullRequests(
      partial<TaskRepository>({
        waitingOnPullRequestsOpenedBefore: async () => [],
        pushedWithoutPullRequestBetween,
        find: async (id) => partial<Task>({ id, recordFoundBranchPullRequest }),
        save,
      }),
      linesOf('review').lines,
      { reconcile, newestFromBranch },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: vi.fn() }),
    ).reconcile();

    expect(applied).toBe(1);
    expect(pushedWithoutPullRequestBetween).toHaveBeenCalledWith(
      new Date('2026-11-27T23:15:00.000Z'),
      new Date('2026-11-30T23:05:00.000Z'),
      50,
    );
    expect(newestFromBranch).toHaveBeenCalledTimes(2);
    expect(newestFromBranch).toHaveBeenCalledWith(
      WORKSPACE,
      API,
      'spotlight/task_5',
    );
    expect(recordFoundBranchPullRequest).toHaveBeenCalledExactlyOnceWith(
      found,
      NOW,
      LINE,
    );
    expect(save).toHaveBeenCalledExactlyOnceWith(took);
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(WORKSPACE, found);
    expect(order).toEqual(['take', 'reconcile']);
  });

  it('keeps the pull request the task took when reconciling it fails, so the next tick asks about it as one the task waits on', async () => {
    const found = PullRequestUrl.of('https://github.com/acme/api/pull/91');
    const took = partial<Task>({});
    const save = vi.fn(async () => {});
    const logger = partial<LoggerPort>({ warn: vi.fn() });

    const applied = await new ReconcileTaskPullRequests(
      partial<TaskRepository>({
        waitingOnPullRequestsOpenedBefore: async () => [],
        pushedWithoutPullRequestBetween: async () => [pushedTo('task_8', API)],
        find: async (id) =>
          partial<Task>({ id, recordFoundBranchPullRequest: () => took }),
        save,
      }),
      linesOf('review').lines,
      {
        reconcile: async () => {
          throw new Error('GitHub sent no answer');
        },
        newestFromBranch: async () => found,
      },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      logger,
    ).reconcile();

    expect(applied).toBe(0);
    expect(save).toHaveBeenCalledExactlyOnceWith(took);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('stops asking for this tick once GitHub rate-limits it', async () => {
    const reconcile = vi.fn(async () => {
      throw new UpstreamError('GitHub would not return', 'rate limit', 403);
    });
    const pushedWithoutPullRequestBetween = vi.fn(async () => []);
    const logger = partial<LoggerPort>({ warn: vi.fn() });

    const applied = await new ReconcileTaskPullRequests(
      partial<TaskRepository>({
        waitingOnPullRequestsOpenedBefore: async () => [
          waitingOn('task_1', 'review', 65, 66),
        ],
        pushedWithoutPullRequestBetween,
      }),
      linesOf('review').lines,
      { reconcile, newestFromBranch: vi.fn() },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      logger,
    ).reconcile();

    expect(applied).toBe(0);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(pushedWithoutPullRequestBetween).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('stops asking for this tick once the allowance left is kept for live work', async () => {
    const reconcile = vi.fn(async () => {
      throw new UpstreamLimitError('GET /repos/o/r/pulls/65', NOW);
    });
    const pushedWithoutPullRequestBetween = vi.fn(async () => []);
    const logger = partial<LoggerPort>({ warn: vi.fn() });

    const applied = await new ReconcileTaskPullRequests(
      partial<TaskRepository>({
        waitingOnPullRequestsOpenedBefore: async () => [
          waitingOn('task_1', 'review', 65, 66),
        ],
        pushedWithoutPullRequestBetween,
      }),
      linesOf('review').lines,
      { reconcile, newestFromBranch: vi.fn() },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      logger,
    ).reconcile();

    expect(applied).toBe(0);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(pushedWithoutPullRequestBetween).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
