import type { PullRequestReconciliationPort } from '@github/application/ports/pull-request-reconciliation.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export const RECONCILE_EVERY_MS = 10 * 60_000;

// A pull request opened at least this long ago that GitHub still reported as open is checked, so a merge that its webhook missed is found within about twice this time.
const OPEN_LONGER_THAN_MS = 10 * 60_000;

const TASKS_PER_TICK = 100;

// GitHub can lose the webhook of a merge or a close. The task then waits at the end of its line, and its dependents with it, until a person moves it. This asks GitHub about the open pull requests of the tasks that wait on them, and applies a merge or close that GitHub never reported, as its webhook would have.
export class ReconcileTaskPullRequests {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly reconciliation: PullRequestReconciliationPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async reconcile(): Promise<number> {
    const before = new Date(this.clock.now().getTime() - OPEN_LONGER_THAN_MS);
    const lines = new Map<string, Promise<LineMap | null>>();
    let applied = 0;

    for (const task of await this.tasks.waitingOnPullRequestsOpenedBefore(
      before,
      TASKS_PER_TICK,
    )) {
      const station = task.stationId.value;

      if (!lines.has(station)) {
        lines.set(station, this.lineOf(task.stationId));
      }

      const line = await lines.get(station);

      if (!line) {
        continue;
      }

      for (const pullRequest of task.pullRequestsAwaitedSince(before, line)) {
        try {
          applied += (await this.reconciliation.reconcile(
            task.workspaceId,
            pullRequest,
          ))
            ? 1
            : 0;
        } catch (error) {
          this.logger.warn(
            {
              err: error,
              workspaceId: task.workspaceId.value,
              taskId: task.id.value,
              pullRequest: pullRequest.value,
            },
            'Could not ask GitHub whether a task pull request is still open',
          );
        }
      }
    }

    return applied;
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
