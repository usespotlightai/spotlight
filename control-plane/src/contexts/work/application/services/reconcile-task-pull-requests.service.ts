import type { PullRequestReconciliationPort } from '@github/application/ports/pull-request-reconciliation.port';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export const RECONCILE_EVERY_MS = 10 * 60_000;

// A pull request opened at least this long ago that GitHub still reported as open is checked, so a merge that its webhook missed is found within about twice this time.
const OPEN_LONGER_THAN_MS = 10 * 60_000;

// A branch pushed this long ago with no pull request known is no longer asked about.
const PUSHED_WITHIN_MS = 3 * 24 * 60 * 60_000;

const TASKS_PER_TICK = 100;

const BRANCHES_PER_TICK = 50;

const TOO_MANY = 429;

const FORBIDDEN = 403;

// Spotlight itself refuses a background read once the allowance left is kept for live work, with no status.
const rateLimited = (error: unknown): boolean =>
  error instanceof UpstreamLimitError ||
  (error instanceof UpstreamError &&
    error.retryable &&
    (error.status === TOO_MANY || error.status === FORBIDDEN));

class RateLimited extends Error {}

// GitHub can lose the webhooks of a pull request. The task then waits at the end of its line, and its dependents with it, until a person moves it. This asks GitHub about the open pull requests the tasks wait on, and about the branches they pushed with no pull request known, and applies what GitHub never reported, as its webhooks would have.
export class ReconcileTaskPullRequests {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly reconciliation: PullRequestReconciliationPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async reconcile(): Promise<number> {
    const now = this.clock.now().getTime();
    const before = new Date(now - OPEN_LONGER_THAN_MS);
    const since = new Date(now - PUSHED_WITHIN_MS);
    const lines = new Map<string, Promise<LineMap | null>>();
    let applied = 0;

    try {
      for (const task of await this.tasks.waitingOnPullRequestsOpenedBefore(
        before,
        TASKS_PER_TICK,
      )) {
        const line = await this.cachedLine(lines, task);

        if (!line) {
          continue;
        }

        for (const pullRequest of task.pullRequestsAwaitedSince(before, line)) {
          applied += await this.asking(task, pullRequest.value, () =>
            this.reconciliation.reconcile(task.workspaceId, pullRequest),
          );
        }
      }

      for (const task of await this.tasks.pushedWithoutPullRequestBetween(
        since,
        before,
        BRANCHES_PER_TICK,
      )) {
        const line = await this.cachedLine(lines, task);

        if (!line) {
          continue;
        }

        for (const repository of task.branchPushesAwaitingPullRequest(
          { since, before },
          line,
        )) {
          applied += await this.asking(
            task,
            `${repository.value}:${task.branch.value}`,
            () => this.fromBranch(task, repository, line),
          );
        }
      }
    } catch (error) {
      if (!(error instanceof RateLimited)) {
        throw error;
      }

      this.logger.warn(
        { applied },
        'GitHub rate-limited asking about task pull requests; the next tick goes on',
      );
    }

    return applied;
  }

  // The task takes the pull request first, so the close that reconciling it then applies reaches the task.
  private async fromBranch(
    task: Task,
    repository: Repository,
    line: LineMap,
  ): Promise<boolean> {
    const url = await this.reconciliation.newestFromBranch(
      task.workspaceId,
      repository,
      task.branch.value,
    );

    if (!url) {
      return false;
    }

    const took = await this.took(task, url, line);

    return (await this.reconciliation.reconcile(task.workspaceId, url)) || took;
  }

  private took(
    task: Task,
    url: PullRequestUrl,
    line: LineMap,
  ): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      const current = await this.tasks.find(task.id);
      const taken = current?.recordFoundBranchPullRequest(
        url,
        this.clock.now(),
        line,
      );

      if (!current || !taken || taken === current) {
        return false;
      }

      await this.tasks.save(taken);

      return true;
    });
  }

  private async asking(
    task: Task,
    about: string,
    ask: () => Promise<boolean>,
  ): Promise<number> {
    try {
      return (await ask()) ? 1 : 0;
    } catch (error) {
      if (rateLimited(error)) {
        throw new RateLimited();
      }

      this.logger.warn(
        {
          err: error,
          workspaceId: task.workspaceId.value,
          taskId: task.id.value,
          about,
        },
        'Could not ask GitHub about a pull request a task waits on',
      );

      return 0;
    }
  }

  private cachedLine(
    lines: Map<string, Promise<LineMap | null>>,
    task: Task,
  ): Promise<LineMap | null> {
    const station = task.stationId.value;
    const cached = lines.get(station) ?? this.lineOf(task.stationId);

    lines.set(station, cached);

    return cached;
  }

  private async lineOf(stationId: StationId): Promise<LineMap | null> {
    try {
      const line = await this.lines.findByStation(stationId);

      if (!line) {
        this.logger.warn(
          { stationId: stationId.value },
          'Found no line for a station whose tasks wait on pull requests',
        );
      }

      return line;
    } catch (error) {
      this.logger.warn(
        { err: error, stationId: stationId.value },
        'Could not read the line of a station whose tasks wait on pull requests',
      );

      return null;
    }
  }
}
