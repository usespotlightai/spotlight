import type {
  LeasedWork,
  RunnersPort,
} from '@runners/application/ports/runners.port';
import {
  type ReviewWorkPort,
  type ClaimedReviewWork,
  claimedWork,
} from '@runs/application/ports/review-work.port';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { RunGrantsPort } from '@secrets/application/ports/run-grants.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

const ATTEMPTS = 3;

export class ClaimsTaken {
  constructor(
    private readonly runs: RunRepository,
    private readonly reviewing: ReviewWorkPort,
    private readonly runners: RunnersPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly grants: RunGrantsPort,
    private readonly transaction: TransactionPort,
  ) {}

  async run(claimed: Run, runner: RunnerId): Promise<void> {
    await this.taken(runner, { kind: 'run', id: claimed.id.value }, () =>
      this.runUnclaimed(claimed, runner),
    );
    this.logger.info(
      {
        ...claimed.tags.value,
        workspaceId: claimed.workspaceId.value,
        runId: claimed.id.value,
        runnerId: runner.value,
        attempt: claimed.attempt,
      },
      'Claimed a run',
    );
  }

  async dropRun(claimed: Run, runner: RunnerId): Promise<void> {
    await this.runUnclaimed(claimed, runner);
  }

  // The runner may not get what the run needs. The run waits in the queue again, on the same attempt, and the runner claims nothing more.
  async putBack(
    claimed: Run,
    runner: RunnerId,
    because: string,
  ): Promise<void> {
    await this.runUnclaimed(claimed, runner);
    await this.runners.release(runner, this.clock.now());
    this.logger.info(
      {
        workspaceId: claimed.workspaceId.value,
        runId: claimed.id.value,
        runnerId: runner.value,
        because,
      },
      'Put a run back in the queue',
    );
  }

  async reviewWork(
    claimed: ClaimedReviewWork,
    runner: RunnerId,
  ): Promise<void> {
    const work = claimedWork(claimed);

    await this.taken(runner, { kind: work.kind, id: work.id.value }, () =>
      this.reviewing.unclaim(work, runner, this.clock.now()),
    );
    this.logger.info(
      { workKind: work.kind, workId: work.id.value, runnerId: runner.value },
      'Claimed review work',
    );
  }

  private async taken(
    runner: RunnerId,
    work: LeasedWork,
    unclaimed: () => Promise<void>,
  ): Promise<void> {
    try {
      await this.runners.claim(runner, work, this.clock.now());
    } catch (notTaken) {
      try {
        await unclaimed();
      } catch (error) {
        this.logger.warn(
          {
            runnerId: runner.value,
            work: work.id,
            error: error instanceof Error ? error.message : String(error),
          },
          'Work that its runner could not claim stayed claimed, so it waits until its lease expires',
        );
      }

      throw notTaken;
    }
  }

  private async runUnclaimed(claimed: Run, runner: RunnerId): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const existing = await this.runs.findById(claimed.id);

      if (!existing?.isLeasedBy(runner)) {
        return;
      }

      try {
        // Together, so that no other runner claims the run while the secrets are still sealed to this one.
        await this.transaction.inTransaction(async () => {
          await this.runs.save(existing.unclaimedBy(runner, this.clock.now()));
          await this.grants.handedBack({
            workspaceId: existing.workspaceId.value,
            runId: existing.id.value,
            attempt: existing.attempt.number,
          });
        });
        return;
      } catch (error) {
        if (
          !(error instanceof RunVersionConflictError) ||
          attempt >= ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }
}
