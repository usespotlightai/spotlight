import { UsageLimitHold } from '@runs/domain/aggregates/usage-limit-hold.aggregate';
import { UsageLimitHoldVersionConflictError } from '@runs/domain/exceptions/usage-limit-hold-version-conflict.error';
import type { UsageLimitHoldRepository } from '@runs/domain/repositories/usage-limit-hold.repository';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

interface HarnessedRun {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly harness: HarnessId;
}

// Many runs meet a limit at once; when another of them changed the hold first, the change is made again on what it saved, a few times at most.
export class UsageLimitHolds {
  constructor(private readonly holds: UsageLimitHoldRepository) {}

  limited(run: HarnessedRun, resetsAt: Date | null, now: Date): Promise<void> {
    return this.changed(run, (found) =>
      found
        ? found.limitedAgain(resetsAt, now, run.id)
        : UsageLimitHold.placed({
            workspaceId: run.workspaceId,
            harness: run.harness,
            resetsAt,
            now,
          }),
    );
  }

  ranPast(run: HarnessedRun, now: Date): Promise<void> {
    return this.changed(run, (found) => found?.passedBy(run.id, now) ?? null);
  }

  unprobedBy(run: HarnessedRun): Promise<void> {
    return this.changed(run, (found) => found?.unprobedBy(run.id) ?? null);
  }

  /** Whether a hold on its harness lets this run be claimed now. The first claim once the hold expired takes the one run it lets through; a claim that loses that race is turned away. */
  async letsThrough(run: HarnessedRun, now: Date): Promise<boolean> {
    const found = await this.holds.find(run.workspaceId, run.harness);
    const admitted = found ? found.admit(run.id, now) : null;

    if (!found || admitted === found) {
      return true;
    }

    if (!admitted) {
      return false;
    }

    try {
      await this.holds.save(admitted);
      return true;
    } catch (error) {
      if (error instanceof UsageLimitHoldVersionConflictError) {
        return false;
      }
      throw error;
    }
  }

  /** The run let through left its attempt without ending it, so it never showed whether the limit reset: the next claim is let through instead. */
  async probeLeft(workspaceId: WorkspaceId, runId: RunId): Promise<void> {
    const probed = (await this.holds.in([workspaceId])).find((each) =>
      each.probedBy(runId),
    );

    if (probed) {
      await this.unprobedBy({
        id: runId,
        workspaceId,
        harness: probed.harness,
      });
    }
  }

  private async changed(
    run: HarnessedRun,
    change: (found: UsageLimitHold | null) => UsageLimitHold | null,
  ): Promise<void> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const found = await this.holds.find(run.workspaceId, run.harness);
      const changed = change(found);

      if (changed === null || changed === found) {
        return;
      }

      try {
        await this.holds.save(changed);
        return;
      } catch (error) {
        if (!(error instanceof UsageLimitHoldVersionConflictError)) {
          throw error;
        }
      }
    }
  }
}
