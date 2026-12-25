import type { CheckRunsPort } from '@github/application/ports/check-runs.port';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import type { SuiteRerun } from '@github/domain/value-objects/pull-request-checks.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { textOfError } from '@shared-kernel/application/services/text-of-error';

export const RERUN_EVERY_MS = 30_000;

const BATCH = 50;

export class InfrastructureReruns {
  constructor(
    private readonly pullRequests: PullRequestRepository,
    private readonly checkRuns: CheckRunsPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async rerunDue(): Promise<number> {
    const now = this.clock.now();
    const due = await this.pullRequests.withInfrastructureRerunsDueBy(
      now,
      BATCH,
    );
    let requested = 0;

    for (const pullRequest of due) {
      for (const rerun of await this.claimed(pullRequest, now)) {
        requested += await this.rerun(pullRequest, rerun);
      }
    }

    return requested;
  }

  private claimed(
    pullRequest: PullRequest,
    now: Date,
  ): Promise<readonly SuiteRerun[]> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.pullRequests.lockedAt(
        pullRequest.workspaceId,
        pullRequest.url,
      );
      const reruns = locked?.dueReruns(now) ?? [];

      if (locked && reruns.length > 0) {
        await this.pullRequests.save(
          locked.requestReruns(
            reruns.map((each) => each.suite),
            now,
          ),
        );
      }

      return reruns;
    });
  }

  // Asks GitHub to run each workflow run again. When GitHub refuses one, as without the App permission Actions: read and write, the checks reach the change as failed.
  private async rerun(
    pullRequest: PullRequest,
    rerun: SuiteRerun,
  ): Promise<number> {
    let requested = 0;

    for (const run of rerun.runs) {
      try {
        await this.checkRuns.rerunFailedJobs(
          pullRequest.workspaceId,
          pullRequest.repository,
          run,
        );
        requested += 1;
      } catch (error) {
        this.logger.warn(
          {
            pullRequest: pullRequest.url.value,
            run,
            reason: textOfError(error),
          },
          'GitHub would not run again checks that failed before they started; the GitHub App needs Actions: read and write',
        );
        await this.refused(pullRequest, rerun);

        return requested;
      }
    }

    return requested;
  }

  private refused(pullRequest: PullRequest, rerun: SuiteRerun): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.pullRequests.lockedAt(
        pullRequest.workspaceId,
        pullRequest.url,
      );

      if (locked) {
        await this.pullRequests.save(locked.refuseRerun(rerun));
      }
    });
  }
}
