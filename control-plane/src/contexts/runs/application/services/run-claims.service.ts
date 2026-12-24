import type { ExclusiveClaimLocksPort } from '@runs/application/ports/exclusive-claim-locks.port';
import type { RunTraceLinksPort } from '@runs/application/ports/run-trace-links.port';
import type { RunWaitsPort } from '@runs/application/ports/run-waits.port';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { WorkingCopyArchiveRepository } from '@runs/domain/repositories/working-copy-archive.repository';
import {
  type ClaimCursor,
  ClaimOrder,
  type QueuedRuns,
} from '@runs/domain/services/claim-order';
import type { Claimant } from '@runs/domain/value-objects/claimant';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

const CLAIM_WINDOW = 50;

export class RunClaims {
  constructor(
    private readonly runs: RunRepository,
    private readonly telemetry: TelemetryPort,
    private readonly traces: RunTraceLinksPort,
    private readonly locks: ExclusiveClaimLocksPort,
    private readonly archives: WorkingCopyArchiveRepository,
    private readonly waits: RunWaitsPort,
    private readonly holds: HarnessHolds,
    private readonly logger: LoggerPort,
    private readonly harnessKeys: HeldHarnessKeys,
  ) {}

  async next(by: Claimant, now: Date): Promise<Run | null> {
    let after: ClaimCursor | null = null;

    for (;;) {
      const page = await this.runs.claimCandidates(by, now, {
        max: CLAIM_WINDOW,
        after,
      });
      const claimed = await this.firstClaimed(page, by, now);

      if (claimed || page.waiting.length < CLAIM_WINDOW) {
        return claimed;
      }

      after = ClaimOrder.cursorAfter(page.waiting);
    }
  }

  async waitsFor(by: Claimant, now: Date): Promise<boolean> {
    let after: ClaimCursor | null = null;

    for (;;) {
      const page = await this.runs.claimCandidates(by, now, {
        max: CLAIM_WINDOW,
        after,
      });

      if ((await this.inOrder(page, by, now)).length > 0) {
        return true;
      }

      if (page.waiting.length < CLAIM_WINDOW) {
        return false;
      }

      after = ClaimOrder.cursorAfter(page.waiting);
    }
  }

  private async inOrder(
    page: QueuedRuns,
    by: Claimant,
    now: Date,
  ): Promise<Run[]> {
    const archived = ClaimOrder.needsArchivedKeys(by)
      ? await this.archives.completedKeysAmong(
          by.workspaceId,
          page.waiting.flatMap((each) =>
            each.workingCopyKey ? [each.workingCopyKey] : [],
          ),
        )
      : [];

    return ClaimOrder.inOrder(page, by, now, archived);
  }

  private async firstClaimed(
    page: QueuedRuns,
    by: Claimant,
    now: Date,
  ): Promise<Run | null> {
    for (const run of await this.inOrder(page, by, now)) {
      // It runs with the harness keys its workspace holds now, not those it held when it was queued (R11-P2-129). Read before a hold lets it through, so a failed read leaves no probe taken.
      const keys = await this.harnessKeys.of(run.workspaceId, run.harness);

      if (!(await this.holds.letsThrough(run, by.runner, now))) {
        continue;
      }

      const claimed = run.wearingHarnessKeys(keys).claim(by, now);

      if (!(await this.saved(claimed))) {
        await this.unprobed(run, by.runner, now);
        continue;
      }

      await this.forgetWait(claimed);
      await this.traces.linkActiveSpanTo(claimed.id);
      this.telemetry.measure(
        'spotlight.runs.claim_wait_seconds',
        Math.max(0, (now.getTime() - run.queuedAt.getTime()) / 1000),
        { 'spotlight.run.kind': claimed.requester.kind },
      );

      return claimed;
    }

    return null;
  }

  // The run is claimed already, so a failure here must not fail the claim. A wait that stays is hidden once the run leaves the queue.
  private async forgetWait(claimed: Run): Promise<void> {
    try {
      await this.waits.clear(claimed.id);
    } catch (error) {
      this.logger.warn(
        { err: error, runId: claimed.id.value },
        'Could not forget why a claimed run waited',
      );
    }
  }

  // A run let through a harness hold that another claim took first frees the hold for the next; should this fail, the hold opens after its probe timeout.
  private async unprobed(run: Run, by: RunnerId, now: Date): Promise<void> {
    try {
      await this.holds.unprobedBy(run, by, now);
    } catch (error) {
      this.logger.warn(
        { err: error, runId: run.id.value },
        'Could not free the harness hold a lost claim was let through',
      );
    }
  }

  private async saved(claimed: Run): Promise<boolean> {
    if (!claimed.policy.exclusive) {
      return this.versioned(claimed);
    }

    return this.locks.claimingFor(claimed.requester, async () =>
      (await this.runs.leasedAmong([claimed.requester])).length > 0
        ? false
        : this.versioned(claimed),
    );
  }

  private async versioned(claimed: Run): Promise<boolean> {
    try {
      await this.runs.save(claimed);
      return true;
    } catch (error) {
      if (error instanceof RunVersionConflictError) {
        return false;
      }
      throw error;
    }
  }
}
