import type { CheckRunsPort } from '@github/application/ports/check-runs.port';
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import type { SuiteRerun } from '@github/domain/value-objects/head-check-suites.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';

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
      const claimed = await this.claimed(pullRequest, now);

      for (const run of claimed.flatMap((each) => each.runs)) {
        requested += (await this.rerun(pullRequest, run)) ? 1 : 0;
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
      const reruns = locked?.infrastructureRerunsDueBy(now) ?? [];

      if (locked && reruns.length > 0) {
        await this.pullRequests.save(
          locked.infrastructureRerunsRequested(
            reruns.map((each) => each.suite),
          ),
        );
      }

      return reruns;
    });
  }

  private async rerun(pullRequest: PullRequest, run: number): Promise<boolean> {
    try {
      await this.checkRuns.rerunFailedJobs(
        pullRequest.workspaceId,
        pullRequest.repository,
        run,
      );

      return true;
    } catch (error) {
      this.logger.warn(
        {
          pullRequest: pullRequest.url.value,
          run,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Could not run again checks that failed on GitHub before they started',
      );

      return false;
    }
  }
}
