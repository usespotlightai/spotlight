import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { CorrectionPattern } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { CorrectionPatternVersionConflictError } from '@maintenance/domain/exceptions/correction-pattern-version-conflict.error';
import type { CorrectionPatternRepository } from '@maintenance/domain/repositories/correction-pattern.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const SWEEP_EVERY_MS = 60 * 60 * 1000;

export class FollowThrough implements PendingJobsPort {
  readonly name = 'Correction pattern follow-through';

  #sweptAt: Date | null = null;

  constructor(
    private readonly patterns: CorrectionPatternRepository,
    private readonly recording: RecordCorrections,
    private readonly work: WorkPort,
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

    await this.changed(taskId, (pattern, now) =>
      pattern.followed(pullRequests, now),
    );
  }

  taskDismissed(taskId: TaskId): Promise<void> {
    return this.changed(taskId, (pattern, now) => pattern.abandoned(now));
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
      const quiet = pattern.quiet(now);

      if (quiet !== pattern) {
        await this.savedUnlessChanged(quiet);
      }
    }
  }

  private async savedUnlessChanged(pattern: CorrectionPattern): Promise<void> {
    try {
      await this.patterns.save(pattern);
    } catch (error) {
      if (!(error instanceof CorrectionPatternVersionConflictError)) {
        throw error;
      }
    }
  }

  private changed(
    taskId: TaskId,
    change: (pattern: CorrectionPattern, now: Date) => CorrectionPattern,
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
