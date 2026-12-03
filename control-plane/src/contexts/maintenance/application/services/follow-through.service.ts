import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { RoutesPort } from '@maintenance/application/ports/routes.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import { lastRevertOf } from '@maintenance/domain/aggregates/correction.aggregate';
import type {
  FixPullRequest,
  Pattern,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const SWEEP_EVERY_MS = 60 * 60 * 1000;

// How long after the outbox recorded that a pull request closed Spotlight lets the outbox deliver the event again when GitHub does not send the files of the fix. The outbox's retries reach past it, so the last ones follow the fix without checking its config, rather than leave the pattern unfollowed.
const CONFIG_FILES_RETRIED_WITHIN_MS = 3 * 60 * 1000;

export class FollowThrough implements PendingJobsPort {
  readonly name = 'Pattern follow-through';

  #sweptAt: Date | null = null;

  constructor(
    private readonly patterns: PatternRepository,
    private readonly corrections: CorrectionRepository,
    private readonly recording: RecordCorrections,
    private readonly work: WorkPort,
    private readonly routes: RoutesPort,
    private readonly configs: StationConfigChecks,
    private readonly lines: LinesPort,
    private readonly filing: PatternFiling,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  async closed(input: {
    workspaceId: WorkspaceId;
    pullRequest: string;
    merged: boolean;
    // When the outbox recorded that the pull request closed.
    recordedAt: Date;
  }): Promise<void> {
    const taskId = await this.work.taskWithPullRequest(
      input.workspaceId,
      input.pullRequest,
    );

    if (!taskId) {
      return;
    }

    const task = await this.work.task(taskId);
    const others = (task?.pullRequests ?? []).filter(
      (each) => each.url !== input.pullRequest,
    );
    const pullRequests = [
      ...others,
      { url: input.pullRequest, merged: input.merged, closed: true },
    ];

    // Read first, since it can throw for the outbox to deliver the event again.
    const configFiles = await this.configFilesOf(
      taskId,
      pullRequests,
      this.clock.now().getTime() - input.recordedAt.getTime() >=
        CONFIG_FILES_RETRIED_WITHIN_MS,
    );

    await this.recording.decided(taskId);

    await this.changed(taskId, (pattern, now) =>
      pattern.followed(pullRequests, now, configFiles),
    );
  }

  // A person reverted a merged pull request: when it is the fix of a pattern's task, the fix failed.
  async reverted(input: {
    workspaceId: WorkspaceId;
    pullRequest: string;
    revertedBy: string;
    reason: string | null;
  }): Promise<void> {
    const taskId = await this.work.taskWithPullRequest(
      input.workspaceId,
      input.pullRequest,
    );

    if (!taskId) {
      return;
    }

    const revert = {
      by: PullRequestUrl.of(input.revertedBy),
      reason: input.reason,
      fix: PullRequestUrl.of(input.pullRequest),
    };

    await this.changed(taskId, (pattern, now) =>
      pattern.fixReverted(revert, now),
    );
  }

  // The task a pattern was filed to completed without a pull request, so the pattern is watched as any fix is.
  async taskCompleted(taskId: TaskId): Promise<void> {
    const pattern = await this.patterns.fixedIn(taskId);
    const completion = pattern && (await this.completionOf(pattern));

    if (completion) {
      await this.changed(taskId, (current, now) =>
        current.taskCompleted(
          completion.pullRequests,
          now,
          completion.configAppliedAt,
        ),
      );
    }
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

    // Slots are filled even when following a pattern through failed, since a missed event waits for the next sweep.
    try {
      await this.followedThrough(now);
    } finally {
      await this.slotsFilled();
    }
  }

  private async followedThrough(now: Date): Promise<void> {
    for (const pattern of await this.patterns.fixing()) {
      // The config of a fix is read before the pattern counts as resolved, so that a fix that did not reach the runs does not resolve it.
      const next = (
        await this.configRead(
          await this.handFixDated(
            await this.fixRevertedEarlier(await this.searchEnded(pattern)),
            now,
          ),
          now,
        )
      ).quiet(now);

      if (next !== pattern) {
        await this.savedUnlessChanged(next);
      }
    }

    // Also frees the slots of patterns whose task completed while nothing heard it, as ones stuck since before this release.
    for (const pattern of await this.patterns.filedToTasks()) {
      try {
        const completion = await this.completionOf(pattern);
        const next = completion
          ? pattern.taskCompleted(
              completion.pullRequests,
              now,
              completion.configAppliedAt,
            )
          : pattern;

        if (next !== pattern) {
          await this.savedUnlessChanged(next);
        }
      } catch (error) {
        this.logger.warn(
          { err: error, patternId: pattern.id.value },
          'Not following through a pattern whose task may have completed',
        );
      }
    }
  }

  private async slotsFilled(): Promise<void> {
    for (const line of await this.lines.all()) {
      if (!line.files) {
        continue;
      }

      try {
        await this.filing.fillSlots(line.id);
      } catch (error) {
        this.logger.warn(
          { err: error, lineId: line.id.value },
          'Not filing the waiting patterns of a line that files them itself',
        );
      }
    }
  }

  // Read before the transaction, since it asks the lines: the completed task of a filed pattern, and when the line's config was first applied to its station between the task's opening and its completion.
  private async completionOf(pattern: Pattern): Promise<{
    pullRequests: readonly FixPullRequest[];
    configAppliedAt: Date | null;
  } | null> {
    const taskId = pattern.state === 'filed' ? pattern.fixedIn : null;
    const task = taskId && (await this.work.completedTask(taskId));

    if (!task) {
      return null;
    }

    return {
      pullRequests: task.pullRequests,
      configAppliedAt: await this.configs.appliedBetween(
        pattern,
        task.openedAt,
        task.completedAt,
      ),
    };
  }

  // Read before the transaction, since it asks GitHub: the files of the line's station config that the fix that merges now changed.
  private async configFilesOf(
    taskId: TaskId,
    pullRequests: readonly { url: string; merged: boolean }[],
    givingUp: boolean,
  ): Promise<readonly string[]> {
    const pattern = await this.patterns.fixedIn(taskId);

    return pattern?.state === 'filed'
      ? this.configs.configFilesOf(
          pattern,
          pullRequests.filter((each) => each.merged).map((each) => each.url),
          givingUp,
        )
      : [];
  }

  // A hand fix dated when the person marked it, as before R8-26b, is dated earlier where the runs show the change, so the check does not compare the runs with the config the fix already made. It is never dropped here.
  private async handFixDated(pattern: Pattern, now: Date): Promise<Pattern> {
    const markedAt = pattern.fixingSince;

    return markedAt && pattern.redatesHandFix(now)
      ? pattern.handFixRedated(
          await this.configs.handFixAppliedAt(pattern, now, markedAt),
          now,
        )
      : pattern;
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

  // The revert of a task's fix that the corrections recorded before Spotlight followed reverts through, or while no one heard it.
  private async fixRevertedEarlier(pattern: Pattern): Promise<Pattern> {
    const taskId = pattern.state === 'fixing' ? pattern.fixedIn : null;
    const since = pattern.fixingSince;

    if (!taskId || !since) {
      return pattern;
    }

    // A revert from before the fix merged last reverted an earlier fix of the task, which a later one relanded.
    const revert = lastRevertOf(
      (await this.corrections.ofTask(taskId)).filter(
        (each) => each.at.getTime() >= since.getTime(),
      ),
    );

    return revert ? pattern.fixReverted(revert, this.clock.now()) : pattern;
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
