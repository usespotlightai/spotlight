import type { FixChecksPort } from '@maintenance/application/ports/fix-checks.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { StationConfigChecks } from '@maintenance/application/services/station-config-checks.service';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { fixProofOf } from '@maintenance/domain/services/fix-proof';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/**
 * Judges whether the head of each open pull request of a filed maintenance fix shows that the fix removes its pattern's cause, whenever the head moves or a History check is recorded. CI and an agent's review show that a change works, not that it removes the cause, so Spotlight says so itself, where people merge.
 */
export class FixProofs {
  constructor(
    private readonly patterns: PatternRepository,
    private readonly work: WorkPort,
    private readonly checks: FixChecksPort,
    private readonly configs: StationConfigChecks,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
  ) {}

  // A History check was recorded, or a pull request of the task opened: judge the head of each of its open pull requests.
  async judgeTask(taskId: TaskId): Promise<void> {
    const pattern = await this.patterns.fixedIn(taskId);
    const task =
      pattern?.state === 'filed' ? await this.work.task(taskId) : null;

    if (!pattern || !task) {
      return;
    }

    for (const each of task.pullRequests) {
      if (each.merged || each.closed) {
        continue;
      }

      const head = await this.openHeadOf(pattern.workspaceId, each.url);

      if (head !== null) {
        await this.judge(taskId, each.url, head).catch((error: unknown) => {
          this.logger.warn(
            { err: error, pullRequest: each.url },
            'Not judging the head of a maintenance fix now: the next push or History check judges it again',
          );
        });
      }
    }
  }

  // The head of a pull request moved.
  async pushed(input: {
    workspaceId: WorkspaceId;
    pullRequest: string;
    head: string;
  }): Promise<void> {
    const taskId = await this.work.taskWithPullRequest(
      input.workspaceId,
      input.pullRequest,
    );

    if (taskId) {
      await this.judge(taskId, input.pullRequest, input.head);
    }
  }

  private async judge(
    taskId: TaskId,
    pullRequest: string,
    head: string,
  ): Promise<void> {
    const repository = PullRequestUrl.of(pullRequest).repository;
    const found = await this.patterns.fixedIn(taskId);

    if (!repository || found?.state !== 'filed') {
      return;
    }

    // A judge does not wait for GitHub: when it does not send the files, the fix counts as not changing the station config.
    const changesConfig =
      ((await this.configs.configFilesOf(found, [pullRequest], true)) ?? [])
        .length > 0;

    await this.transaction.inTransaction(async () => {
      const pattern = await this.patterns.fixedIn(taskId);

      if (!pattern) {
        return;
      }

      const judged = pattern.judged(
        pullRequest,
        head,
        fixProofOf({
          source: pattern.source,
          check: pattern.historyCheck,
          repository: repository.value,
          head,
          changesConfig,
        }),
        this.clock.now(),
      );

      if (judged !== pattern) {
        await this.patterns.save(judged);
      }
    });
  }

  // GitHub may not answer; the next push or check judges the head again.
  private async openHeadOf(
    workspaceId: WorkspaceId,
    pullRequest: string,
  ): Promise<string | null> {
    try {
      return await this.checks.openHeadOf(workspaceId, pullRequest);
    } catch (error) {
      this.logger.warn(
        { err: error, pullRequest },
        'Not judging the head of a maintenance fix, because GitHub did not return its pull request',
      );
      return null;
    }
  }
}
