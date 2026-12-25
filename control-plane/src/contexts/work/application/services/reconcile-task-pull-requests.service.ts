import type { PullRequestReconciliationPort } from '@github/application/ports/pull-request-reconciliation.port';
import { NotConnectedError } from '@shared-kernel/application/errors/not-connected.error';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamRefusalError } from '@shared-kernel/application/errors/upstream-refusal.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type {
  TaskPlace,
  TaskRepository,
  TaskShare,
} from '@work/domain/repositories/task.repository';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export const RECONCILE_EVERY_MS = 10 * 60_000;

// A pull request opened at least this long ago that GitHub still reported as open is checked, so a merge that its webhook missed is found within about twice this time.
const OPEN_LONGER_THAN_MS = 10 * 60_000;

// A branch pushed this long ago with no pull request known is no longer asked about.
const PUSHED_WITHIN_MS = 3 * 24 * 60 * 60_000;

// Half of the places at most go to one workspace, however many of its tasks wait.
const TASKS_PER_TICK = { max: 100, ofEachWorkspace: 50 };

const BRANCHES_PER_TICK = { max: 50, ofEachWorkspace: 25 };

const TOO_MANY = 429;

const FORBIDDEN = 403;

// Spotlight itself refuses a background read once the allowance left is kept for live work, with no status.
const rateLimited = (error: unknown): boolean =>
  error instanceof UpstreamLimitError ||
  (error instanceof UpstreamError &&
    error.retryable &&
    (error.status === TOO_MANY || error.status === FORBIDDEN));

// GitHub gave no answer, or the workspace is not connected to it.
const isAboutGitHub = (error: unknown): boolean =>
  error instanceof UpstreamError || error instanceof NotConnectedError;

// GitHub can lose the webhooks of a pull request. The task then waits at the end of its line, and its dependents with it, until a person moves it. This asks GitHub about the open pull requests the tasks wait on, and about the branches they pushed with no pull request known, and applies what GitHub never reported, as its webhooks would have.
export class ReconcileTaskPullRequests {
  readonly #entries: EntriesApart;

  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly reconciliation: PullRequestReconciliationPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    apart: EntriesApartOf,
  ) {
    this.#entries = apart.job('Checking the pull requests of tasks');
  }

  async reconcile(): Promise<number> {
    const now = this.clock.now().getTime();
    const before = new Date(now - OPEN_LONGER_THAN_MS);
    const since = new Date(now - PUSHED_WITHIN_MS);
    const lines = new Map<string, Promise<LineMap | null>>();
    // GitHub's allowance is each workspace's own, so one that spent it is left for the next tick and its places go to the others.
    const spent = new Set<string>();
    let applied = 0;

    await this.eachTask(
      TASKS_PER_TICK,
      spent,
      (share) => this.tasks.waitingOnPullRequestsOpenedBefore(before, share),
      async (task) => {
        const line = await this.cachedLine(lines, task);

        for (const pullRequest of line
          ? task.pullRequestsAwaitedSince(before, line)
          : []) {
          applied += await this.asking(spent, task, pullRequest.value, () =>
            this.reconciliation.reconcile(task.workspaceId, pullRequest),
          );
        }
      },
    );

    await this.eachTask(
      BRANCHES_PER_TICK,
      spent,
      (share) =>
        this.tasks.pushedWithoutPullRequestBetween(since, before, share),
      async (task) => {
        const line = await this.cachedLine(lines, task);

        if (!line) {
          return;
        }

        for (const repository of task.branchPushesAwaitingPullRequest(
          { since, before },
          line,
        )) {
          applied += await this.asking(
            spent,
            task,
            `${repository.value}:${task.branch.value}`,
            () => this.fromBranch(task, repository, line),
          );
        }
      },
    );

    return applied;
  }

  // Each task is read on its own, so one that cannot be read keeps no other from being checked.
  private async eachTask(
    { max, ofEachWorkspace }: Pick<TaskShare, 'max' | 'ofEachWorkspace'>,
    spent: ReadonlySet<string>,
    placesFor: (share: TaskShare) => Promise<readonly TaskPlace[]>,
    check: (task: Task) => Promise<void>,
  ): Promise<void> {
    const seen: string[] = [];
    const taken = new Map<string, number>();
    const took = (workspace: string): number => taken.get(workspace) ?? 0;

    for (let left = max; left > 0;) {
      const full = [...taken.keys()].filter(
        (each) => took(each) >= ofEachWorkspace,
      );
      const places = await placesFor({
        max: left,
        ofEachWorkspace,
        exceptWorkspaces: [...spent, ...full].map((each) =>
          WorkspaceId.of(each),
        ),
        exceptTasks: [...this.#entries.resting(), ...seen].map((each) =>
          TaskId.of(each),
        ),
      });
      const asked = left;

      for (const { id, workspaceId } of places) {
        const workspace = workspaceId.value;

        seen.push(id.value);

        if (spent.has(workspace) || took(workspace) >= ofEachWorkspace) {
          continue;
        }

        left -= 1;
        taken.set(workspace, took(workspace) + 1);

        await this.#entries.work(
          {
            key: id.value,
            about: { workspaceId: workspace, taskId: id.value },
          },
          async () => {
            const task = await this.tasks.find(id);

            if (task) {
              await this.unlessChanged(task, () => check(task));
            }
          },
        );
      }

      // Fewer than it asked for: there are no others.
      if (places.length < asked) {
        return;
      }
    }
  }

  // Another writer of the task was first: no fault of the task, so the next tick asks about it again.
  private async unlessChanged(
    task: Task,
    check: () => Promise<void>,
  ): Promise<void> {
    try {
      await check();
    } catch (error) {
      if (!(error instanceof TaskVersionConflictError)) {
        throw error;
      }

      this.logger.info(
        { taskId: task.id.value },
        'Another writer changed a task first; the next tick asks about its pull requests again',
      );
    }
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
    spent: Set<string>,
    task: Task,
    about: string,
    ask: () => Promise<boolean>,
  ): Promise<number> {
    const workspaceId = task.workspaceId.value;

    if (spent.has(workspaceId)) {
      return 0;
    }

    try {
      return (await ask()) ? 1 : 0;
    } catch (error) {
      if (error instanceof UpstreamRefusalError) {
        spent.add(workspaceId);
        this.logger.warn(
          { workspaceId, status: error.status },
          'GitHub gives no access to a workspace, as while its app is suspended there; the next tick asks again about its task pull requests',
        );

        return 0;
      }

      if (rateLimited(error)) {
        spent.add(workspaceId);
        this.logger.warn(
          { workspaceId },
          'GitHub rate-limited asking about task pull requests of a workspace; the next tick goes on',
        );

        return 0;
      }

      // Anything else says nothing of GitHub: it fails the task, or ends the pass when it is an outage.
      if (!isAboutGitHub(error)) {
        throw error;
      }

      this.logger.warn(
        {
          err: error,
          workspaceId,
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
