import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamRefusalError } from '@shared-kernel/application/errors/upstream-refusal.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import {
  entriesApart,
  FakeOutage,
} from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type {
  TaskPlace,
  TaskRepository,
  TaskShare,
} from '@work/domain/repositories/task.repository';
import { Branch } from '@work/domain/value-objects/branch.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-30T23:15:00.000Z');
const WORKSPACE = WorkspaceId.of('ws_1');

const LINE = partial<LineMap>({});

const waitingOn = (id: string, station: string, ...numbers: number[]): Task =>
  waitingIn(WORKSPACE, id, station, ...numbers);

const waitingIn = (
  workspaceId: WorkspaceId,
  id: string,
  station: string,
  ...numbers: number[]
): Task =>
  partial<Task>({
    id: TaskId.of(id),
    workspaceId,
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

// What the repository gives for a share, in the order given.
const shareOf = (
  all: readonly Task[],
  share: TaskShare,
): readonly TaskPlace[] => {
  const taken = new Map<string, number>();

  return all
    .filter(
      ({ id, workspaceId }) =>
        !share.exceptTasks.some((each) => each.equals(id)) &&
        !share.exceptWorkspaces.some((each) => each.equals(workspaceId)),
    )
    .filter(({ workspaceId }) => {
      const nth = (taken.get(workspaceId.value) ?? 0) + 1;

      taken.set(workspaceId.value, nth);
      return nth <= share.ofEachWorkspace;
    })
    .slice(0, share.max);
};

const tasksOf = (
  waiting: readonly Task[],
  pushed: readonly Task[] = [],
  more: Partial<TaskRepository> = {},
) => {
  const waitingOnPullRequestsOpenedBefore = vi.fn(
    async (_before: Date, share: TaskShare) => shareOf(waiting, share),
  );
  const pushedWithoutPullRequestBetween = vi.fn(
    async (_since: Date, _before: Date, share: TaskShare) =>
      shareOf(pushed, share),
  );

  return {
    waitingOnPullRequestsOpenedBefore,
    pushedWithoutPullRequestBetween,
    tasks: partial<TaskRepository>({
      waitingOnPullRequestsOpenedBefore,
      pushedWithoutPullRequestBetween,
      find: async (id) =>
        [...waiting, ...pushed].find((each) => each.id.equals(id)) ?? null,
      ...more,
    }),
  };
};

const { apart } = entriesApart(() => NOW);

describe('ReconcileTaskPullRequests', () => {
  it('asks about pull requests opened over ten minutes ago, reads each line once, and goes on past one GitHub fails on or a task whose line is gone', async () => {
    const { tasks, waitingOnPullRequestsOpenedBefore } = tasksOf([
      waitingOn('task_1', 'review', 65, 66),
      waitingOn('task_2', 'review', 73),
      waitingOn('task_3', 'gone', 80),
      waitingOn('task_4', 'gone', 81),
    ]);
    const { lines, findByStation } = linesOf('review');
    const reconcile = vi.fn(
      async (_workspace: WorkspaceId, url: PullRequestUrl) => {
        if (url.number === 65) {
          throw new UpstreamError('GitHub', 'sent no answer');
        }

        return url.number === 66;
      },
    );
    const logger = partial<LoggerPort>({ warn: vi.fn() });

    const applied = await new ReconcileTaskPullRequests(
      tasks,
      lines,
      { reconcile, newestFromBranch: vi.fn() },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      logger,
      apart,
    ).reconcile();

    expect(applied).toBe(1);
    expect(waitingOnPullRequestsOpenedBefore).toHaveBeenCalledWith(
      new Date('2026-11-30T23:05:00.000Z'),
      {
        max: 100,
        ofEachWorkspace: 50,
        exceptWorkspaces: [],
        exceptTasks: [],
      },
    );
    expect(reconcile).toHaveBeenCalledTimes(3);
    expect(findByStation).toHaveBeenCalledTimes(2);
    expect(findByStation).toHaveBeenCalledWith(StationId.of('review'));
    // One warning for the failed pull request, and one for the station whose line is gone, not one per task.
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('asks GitHub for the pull request from each branch pushed in the last three days with none known, has the task take it, then reconciles it', async () => {
    const found = PullRequestUrl.of('https://github.com/acme/api/pull/90');
    const pushed = [
      pushedTo('task_5', API),
      pushedTo('task_6'),
      pushedTo('task_7', API),
    ];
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

    const { tasks, pushedWithoutPullRequestBetween } = tasksOf([], pushed, {
      find: async (id) => {
        const found = pushed.find((each) => each.id.equals(id));

        return found
          ? partial<Task>({ ...found, recordFoundBranchPullRequest })
          : null;
      },
      save,
    });

    const applied = await new ReconcileTaskPullRequests(
      tasks,
      linesOf('review').lines,
      { reconcile, newestFromBranch },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: vi.fn() }),
      apart,
    ).reconcile();

    expect(applied).toBe(1);
    expect(pushedWithoutPullRequestBetween).toHaveBeenCalledWith(
      new Date('2026-11-27T23:15:00.000Z'),
      new Date('2026-11-30T23:05:00.000Z'),
      {
        max: 50,
        ofEachWorkspace: 25,
        exceptWorkspaces: [],
        exceptTasks: [],
      },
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
      tasksOf([], [pushedTo('task_8', API)], {
        find: async () =>
          partial<Task>({
            ...pushedTo('task_8', API),
            recordFoundBranchPullRequest: () => took,
          }),
        save,
      }).tasks,
      linesOf('review').lines,
      {
        reconcile: async () => {
          throw new UpstreamError('GitHub', 'sent no answer');
        },
        newestFromBranch: async () => found,
      },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      logger,
      apart,
    ).reconcile();

    expect(applied).toBe(0);
    expect(save).toHaveBeenCalledExactlyOnceWith(took);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('stops asking for a workspace for this tick once GitHub rate-limits it', async () => {
    const reconcile = vi.fn(async () => {
      throw new UpstreamError('GitHub would not return', 'rate limit', 403);
    });
    const newestFromBranch = vi.fn(async () => null);
    const logger = partial<LoggerPort>({ warn: vi.fn() });

    const applied = await new ReconcileTaskPullRequests(
      tasksOf(
        [waitingOn('task_1', 'review', 65, 66)],
        [pushedTo('task_2', API)],
      ).tasks,
      linesOf('review').lines,
      { reconcile, newestFromBranch },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      logger,
      apart,
    ).reconcile();

    expect(applied).toBe(0);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(newestFromBranch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('stops asking for a workspace for this tick once its allowance left is kept for live work', async () => {
    const reconcile = vi.fn(async () => {
      throw new UpstreamLimitError('GET /repos/o/r/pulls/65', NOW);
    });
    const newestFromBranch = vi.fn(async () => null);
    const logger = partial<LoggerPort>({ warn: vi.fn() });

    const applied = await new ReconcileTaskPullRequests(
      tasksOf(
        [waitingOn('task_1', 'review', 65, 66)],
        [pushedTo('task_2', API)],
      ).tasks,
      linesOf('review').lines,
      { reconcile, newestFromBranch },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      logger,
      apart,
    ).reconcile();

    expect(applied).toBe(0);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(newestFromBranch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('goes on with the other workspaces once the allowance of one is spent', async () => {
    const other = WorkspaceId.of('ws_2');
    const reconcile = vi.fn(async (workspace: WorkspaceId) => {
      if (workspace.equals(WORKSPACE)) {
        throw new UpstreamLimitError('GET /repos/o/r/pulls/65', NOW);
      }

      return true;
    });
    const newestFromBranch = vi.fn(async () => null);
    const logger = partial<LoggerPort>({ warn: vi.fn() });

    const applied = await new ReconcileTaskPullRequests(
      tasksOf(
        [
          waitingOn('task_1', 'review', 65, 66),
          waitingIn(other, 'task_2', 'review', 70),
          waitingOn('task_3', 'review', 67),
          waitingIn(other, 'task_4', 'review', 71),
        ],
        [pushedTo('task_5', API)],
      ).tasks,
      linesOf('review').lines,
      { reconcile, newestFromBranch },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      logger,
      apart,
    ).reconcile();

    expect(applied).toBe(2);
    expect(reconcile.mock.calls.map(([workspace]) => workspace.value)).toEqual([
      'ws_1',
      'ws_2',
      'ws_2',
    ]);
    expect(newestFromBranch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('gives one workspace half of the places at most, and the places of one whose allowance is spent to the others', async () => {
    const spent = WorkspaceId.of('ws_spent');
    const many = WorkspaceId.of('ws_many');
    const few = WorkspaceId.of('ws_few');
    const of = (workspace: WorkspaceId, count: number) =>
      Array.from({ length: count }, (_, at) =>
        waitingIn(workspace, `${workspace.value}_${at}`, 'review', at + 1),
      );
    const asked = new Map<string, number>();
    const { tasks, waitingOnPullRequestsOpenedBefore } = tasksOf([
      ...of(spent, 60),
      ...of(many, 60),
      ...of(few, 30),
    ]);

    const applied = await new ReconcileTaskPullRequests(
      tasks,
      linesOf('review').lines,
      {
        reconcile: async ({ value }) => {
          asked.set(value, (asked.get(value) ?? 0) + 1);
          if (value === 'ws_spent') {
            throw new UpstreamLimitError('GET /repos/o/r/pulls/1', NOW);
          }
          return true;
        },
        newestFromBranch: vi.fn(),
      },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: vi.fn() }),
      apart,
    ).reconcile();

    expect(applied).toBe(80);
    expect([...asked]).toEqual([
      ['ws_spent', 1],
      ['ws_many', 50],
      ['ws_few', 30],
    ]);
    expect(waitingOnPullRequestsOpenedBefore).toHaveBeenCalledTimes(2);
  });

  it('checks the tasks behind one that cannot be read, reports that one, and leaves it out for a while', async () => {
    const other = waitingIn(WorkspaceId.of('ws_2'), 'task_2', 'review', 70);
    const bad = waitingOn('task_1', 'review', 65);
    const { apart: own, reported } = entriesApart(() => NOW);
    const reconcile = vi.fn(async () => true);
    const { tasks, waitingOnPullRequestsOpenedBefore } = tasksOf(
      [bad, other],
      [],
      {
        find: async (id) => {
          if (id.equals(bad.id)) {
            throw new Error('A stored approval intent is padded');
          }
          return other;
        },
      },
    );
    const service = new ReconcileTaskPullRequests(
      tasks,
      linesOf('review').lines,
      { reconcile, newestFromBranch: vi.fn() },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: vi.fn() }),
      own,
    );

    expect(await service.reconcile()).toBe(1);
    expect(await service.reconcile()).toBe(1);

    expect(reported).toMatchObject([
      { about: { workspaceId: 'ws_1', taskId: 'task_1' } },
    ]);
    expect(waitingOnPullRequestsOpenedBefore).toHaveBeenLastCalledWith(
      expect.any(Date),
      expect.objectContaining({ exceptTasks: [TaskId.of('task_1')] }),
    );
  });

  it('leaves out a task whose pull request fails for another reason than GitHub, and reports it', async () => {
    const { tasks } = tasksOf([
      waitingOn('task_1', 'review', 65),
      waitingOn('task_2', 'review', 66),
    ]);
    const { apart: kept, reported } = entriesApart(() => NOW);
    const broken = new Error('The pull request is not stored');
    const reconcile = vi.fn(
      async (_workspace: WorkspaceId, url: PullRequestUrl) => {
        if (url.number === 65) {
          throw broken;
        }

        return true;
      },
    );
    const checking = new ReconcileTaskPullRequests(
      tasks,
      linesOf('review').lines,
      { reconcile, newestFromBranch: vi.fn() },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: vi.fn() }),
      kept,
    );

    expect(await checking.reconcile()).toBe(1);
    expect(await checking.reconcile()).toBe(1);

    expect(reconcile).toHaveBeenCalledTimes(3);
    expect(reported).toMatchObject([
      { error: broken, about: { taskId: 'task_1' } },
    ]);
  });

  it('goes on asking about the tasks of a workspace that is no longer connected to GitHub', async () => {
    const { apart: kept, reported } = entriesApart(() => NOW);
    const reconcile = vi.fn(async () => {
      throw new NoGitHubInstallationError();
    });

    await new ReconcileTaskPullRequests(
      tasksOf([waitingOn('task_1', 'review', 65, 66)]).tasks,
      linesOf('review').lines,
      { reconcile, newestFromBranch: vi.fn() },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: vi.fn() }),
      kept,
    ).reconcile();

    expect(reconcile).toHaveBeenCalledTimes(2);
    expect(reported).toEqual([]);
  });

  it('leaves out and reports a task that is refused for another reason than a missing connection', async () => {
    class PaddedNameError extends ApplicationError {
      readonly kind = 'invalid' as const;
    }

    const { apart: kept, reported } = entriesApart(() => NOW);
    const refused = new PaddedNameError('The name is padded');

    await new ReconcileTaskPullRequests(
      tasksOf([waitingOn('task_1', 'review', 65)]).tasks,
      linesOf('review').lines,
      {
        reconcile: () => Promise.reject(refused),
        newestFromBranch: vi.fn(),
      },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: vi.fn() }),
      kept,
    ).reconcile();

    expect(reported).toMatchObject([{ error: refused }]);
  });

  it('asks again with the next tick about a task that another writer changed first, and reports nothing', async () => {
    const { apart: kept, logged, reported } = entriesApart(() => NOW);
    const found = PullRequestUrl.of('https://github.com/acme/api/pull/90');
    const task = partial<Task>({
      ...pushedTo('task_5', API),
      recordFoundBranchPullRequest: () => partial<Task>({}),
    });
    const info = vi.fn();
    const save = vi
      .fn(async () => {})
      .mockRejectedValueOnce(new TaskVersionConflictError('task_5'));
    const checking = new ReconcileTaskPullRequests(
      tasksOf([], [task], { save }).tasks,
      linesOf('review').lines,
      { reconcile: async () => true, newestFromBranch: async () => found },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn: vi.fn(), info }),
      kept,
    );

    expect(await checking.reconcile()).toBe(0);
    expect(await checking.reconcile()).toBe(1);
    expect([...logged, ...reported]).toEqual([]);
    expect(info).toHaveBeenCalledOnce();
  });

  it('ends the pass at an outage, which is no failure of the task', async () => {
    const { apart: kept, reported } = entriesApart(() => NOW);

    await expect(
      new ReconcileTaskPullRequests(
        tasksOf([waitingOn('task_1', 'review', 65)]).tasks,
        linesOf('review').lines,
        {
          reconcile: async () => {
            throw new FakeOutage();
          },
          newestFromBranch: vi.fn(),
        },
        INLINE,
        partial<ClockPort>({ now: () => NOW }),
        partial<LoggerPort>({ warn: vi.fn() }),
        kept,
      ).reconcile(),
    ).rejects.toBeInstanceOf(FakeOutage);
    expect(reported).toEqual([]);
  });

  it('says that GitHub gives no access to a workspace whose app is suspended, not that it is rate-limited', async () => {
    const reconcile = vi.fn(async () => {
      throw new UpstreamRefusalError('GitHub gave no token', 403);
    });
    const warn = vi.fn();

    await new ReconcileTaskPullRequests(
      tasksOf([waitingOn('task_1', 'review', 65, 66)]).tasks,
      linesOf('review').lines,
      { reconcile, newestFromBranch: vi.fn() },
      INLINE,
      partial<ClockPort>({ now: () => NOW }),
      partial<LoggerPort>({ warn }),
      apart,
    ).reconcile();

    expect(reconcile).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      { workspaceId: 'ws_1', status: 403 },
      expect.stringContaining('gives no access'),
    );
  });
});
