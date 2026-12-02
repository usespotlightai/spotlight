import type { RoutesPort } from '@maintenance/application/ports/routes.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const SWEEP_EVERY_MS = 60 * 60 * 1000;

export class FollowThrough implements PendingJobsPort {
  readonly name = 'Pattern follow-through';

  #sweptAt: Date | null = null;

  constructor(
    private readonly patterns: PatternRepository,
    private readonly recording: RecordCorrections,
    private readonly work: WorkPort,
    private readonly routes: RoutesPort,
    private readonly configs: StationConfigChecks,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async closed(input: {
    workspaceId: WorkspaceId;
    pullRequest: string;
    merged: boolean;
  }): Promise<void> {
    const taskId = await this.work.taskWithPullRequest(
      input.workspaceId,
      input.pullRequest,
    );

    if (!taskId) {
      return;
    }

    await this.recording.decided(taskId);

    const task = await this.work.task(taskId);
    const others = (task?.pullRequests ?? []).filter(
      (each) => each.url !== input.pullRequest,
    );
    const pullRequests = [
      ...others,
      { url: input.pullRequest, merged: input.merged, closed: true },
    ];

    const changesConfig = await this.changesConfig(taskId, pullRequests);

    await this.changed(taskId, (pattern, now) =>
      pattern.followed(pullRequests, now, changesConfig),
    );
  }

  taskDismissed(taskId: TaskId): Promise<void> {
    return this.changed(taskId, (pattern, now) => pattern.abandoned(now));
  }

  // A search of the workspace came to its result: each pattern that went to one and whose search ended without a config change waits for the team again.
  // A pattern a person changed meanwhile is left to them; the others still go back.
  async searchSettled(workspaceId: WorkspaceId): Promise<void> {
    for (const pattern of await this.patterns.fixingBySearch(workspaceId)) {
      const ended = await this.searchEnded(pattern);

      if (ended !== pattern) {
        await this.savedUnlessChanged(ended);
      }
    }
  }

  async processDue(): Promise<void> {
    const now = this.clock.now();

    if (
      this.#sweptAt &&
      now.getTime() - this.#sweptAt.getTime() < SWEEP_EVERY_MS
    ) {
      return;
    }

    this.#sweptAt = now;

    for (const pattern of await this.patterns.fixing()) {
      // The config of a fix is read before the pattern counts as resolved, so that a fix that did not reach the runs does not resolve it.
      const next = (
        await this.configRead(await this.searchEnded(pattern), now)
      ).quiet(now);

      if (next !== pattern) {
        await this.savedUnlessChanged(next);
      }
    }
  }

  // Read before the transaction, since it asks GitHub: whether the fix that merges now changed files of the line's station config.
  private async changesConfig(
    taskId: TaskId,
    pullRequests: readonly { url: string; merged: boolean }[],
  ): Promise<boolean> {
    const pattern = await this.patterns.fixedIn(taskId);

    return pattern?.state === 'filed'
      ? this.configs.changesConfig(
          pattern,
          pullRequests.filter((each) => each.merged).map((each) => each.url),
        )
      : false;
  }

  private async configRead(pattern: Pattern, now: Date): Promise<Pattern> {
    const mergedAt = pattern.configFix?.mergedAt;

    return pattern.checksConfigFix && mergedAt
      ? pattern.stationConfigRead(
          await this.configs.read(pattern, mergedAt, now),
          now,
        )
      : pattern;
  }

  private async searchEnded(pattern: Pattern): Promise<Pattern> {
    if (pattern.state !== 'fixing' || pattern.route?.kind !== 'search') {
      return pattern;
    }

    const progress = await this.routes.progress({
      patternId: pattern.id,
      workspaceId: pattern.workspaceId,
      stationId: pattern.searchedStation,
    });

    return progress.state === 'ended'
      ? pattern.searchEnded(progress.reason, this.clock.now())
      : pattern;
  }

  private async savedUnlessChanged(pattern: Pattern): Promise<void> {
    try {
      await this.patterns.save(pattern);
    } catch (error) {
      if (!(error instanceof PatternVersionConflictError)) {
        throw error;
      }
    }
  }

  private changed(
    taskId: TaskId,
    change: (pattern: Pattern, now: Date) => Pattern,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const pattern = await this.patterns.fixedIn(taskId);
      const next = pattern && change(pattern, this.clock.now());

      if (pattern && next && next !== pattern) {
        await this.patterns.save(next);
      }
    });
  }
}
