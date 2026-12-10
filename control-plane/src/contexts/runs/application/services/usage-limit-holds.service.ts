import { UsageLimitHold } from '@runs/domain/aggregates/usage-limit-hold.aggregate';
import { UsageLimitHoldVersionConflictError } from '@runs/domain/exceptions/usage-limit-hold-version-conflict.error';
import type { UsageLimitHoldRepository } from '@runs/domain/repositories/usage-limit-hold.repository';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

interface Harnessed {
  readonly workspaceId: WorkspaceId;
  readonly harness: HarnessId;
}

// Many runs meet a limit at once; when another of them changed the hold first, it holds already, so the change is let go after a few tries.
export class UsageLimitHolds {
  constructor(private readonly holds: UsageLimitHoldRepository) {}

  limited(at: Harnessed, resetsAt: Date | null, now: Date): Promise<void> {
    return this.changed(at, (found) =>
      found
        ? found.limitedAgain(resetsAt, now)
        : UsageLimitHold.placed({ ...at, resetsAt, now }),
    );
  }

  probedBy(at: Harnessed, runId: RunId, now: Date): Promise<void> {
    return this.changed(at, (found) => found?.probedBy(runId, now) ?? null);
  }

  private async changed(
    at: Harnessed,
    change: (found: UsageLimitHold | null) => UsageLimitHold | null,
  ): Promise<void> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const found = await this.holds.find(at.workspaceId, at.harness);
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
