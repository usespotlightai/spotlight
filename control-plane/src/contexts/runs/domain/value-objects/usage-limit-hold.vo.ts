import type { UsageLimit } from '@runs/domain/value-objects/usage-limit.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The harness of a workspace that hit its usage limit. Until the limit resets, no run of that harness in the workspace is claimed or given a runner.
// Spotlight keys a hold by workspace and harness, not by account: the harness key can come from the host or from a harness profile, and which account a queued run will use is known only when a host starts it.
export class UsageLimitHold {
  private constructor(
    readonly workspaceId: WorkspaceId,
    readonly harness: HarnessId,
    // The limit whose reset ends the hold, with the message the harness gave for it.
    readonly limit: UsageLimit,
    // When a run first hit this limit, and which run.
    readonly since: Date,
    readonly runId: RunId,
  ) {}

  static started(input: {
    readonly workspaceId: WorkspaceId;
    readonly harness: HarnessId;
    readonly limit: UsageLimit;
    readonly runId: RunId;
    readonly at: Date;
  }): UsageLimitHold {
    return new UsageLimitHold(
      input.workspaceId,
      input.harness,
      input.limit,
      input.at,
      input.runId,
    );
  }

  static rehydrate(input: {
    readonly workspaceId: WorkspaceId;
    readonly harness: HarnessId;
    readonly limit: UsageLimit;
    readonly since: Date;
    readonly runId: RunId;
  }): UsageLimitHold {
    return new UsageLimitHold(
      input.workspaceId,
      input.harness,
      input.limit,
      input.since,
      input.runId,
    );
  }

  get resetsAt(): Date {
    return this.limit.resetsAt;
  }

  inForceAt(now: Date): boolean {
    return this.limit.resetsAt.getTime() > now.getTime();
  }

  // Another run of the harness hit a limit. A hold still in force keeps its start and its run, and takes the limit that resets later, with that limit's message. A hold that has ended starts again.
  hit(limit: UsageLimit, runId: RunId, at: Date): UsageLimitHold {
    if (!this.inForceAt(at)) {
      return UsageLimitHold.started({
        workspaceId: this.workspaceId,
        harness: this.harness,
        limit,
        runId,
        at,
      });
    }

    const later =
      limit.resetsAt.getTime() >= this.limit.resetsAt.getTime()
        ? limit
        : this.limit;

    return new UsageLimitHold(
      this.workspaceId,
      this.harness,
      later,
      this.since,
      this.runId,
    );
  }
}
