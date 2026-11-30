import type { UsageLimit } from '@runs/domain/value-objects/usage-limit.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const USAGE_LIMIT_HOLDS = Symbol('USAGE_LIMIT_HOLDS');

// A harness account of a workspace that is paused until its usage limit resets.
export interface UsageLimitHold {
  readonly harness: HarnessId;
  readonly message: string;
  readonly resetsAt: Date;
  readonly resetKnown: boolean;
  // When a run first hit the limit.
  readonly since: Date;
}

export interface UsageLimitHoldsPort {
  // Holds the workspace's runs of a harness until the limit resets. A later reset of the same limit moves the hold later; a hold that has already ended is replaced.
  hold(input: {
    readonly workspaceId: WorkspaceId;
    readonly harness: HarnessId;
    readonly limit: UsageLimit;
    readonly runId: RunId;
    readonly at: Date;
  }): Promise<void>;

  // The holds of a workspace that have not reset by now.
  activeIn(
    workspaceId: WorkspaceId,
    now: Date,
  ): Promise<readonly UsageLimitHold[]>;
}
