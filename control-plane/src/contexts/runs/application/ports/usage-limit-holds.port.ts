import type { UsageLimitHold } from '@runs/domain/value-objects/usage-limit-hold.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const USAGE_LIMIT_HOLDS = Symbol('USAGE_LIMIT_HOLDS');

export interface UsageLimitHoldsPort {
  // Locks the hold of the workspace's harness until the transaction ends, so that two runs that hit the limit at once change it one after the other, and returns it, or null when there is none. It returns a hold that has ended too.
  lock(
    workspaceId: WorkspaceId,
    harness: HarnessId,
  ): Promise<UsageLimitHold | null>;

  save(hold: UsageLimitHold): Promise<void>;

  // The holds of a workspace that have not reset by now.
  activeIn(
    workspaceId: WorkspaceId,
    now: Date,
  ): Promise<readonly UsageLimitHold[]>;
}
