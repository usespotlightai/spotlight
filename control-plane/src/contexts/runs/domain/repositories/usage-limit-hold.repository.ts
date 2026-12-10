import type { UsageLimitHold } from '@runs/domain/aggregates/usage-limit-hold.aggregate';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const USAGE_LIMIT_HOLD_REPOSITORY = Symbol(
  'USAGE_LIMIT_HOLD_REPOSITORY',
);

export interface UsageLimitHoldRepository {
  find(
    workspaceId: WorkspaceId,
    harness: HarnessId,
  ): Promise<UsageLimitHold | null>;

  // The holds on the harnesses of a workspace, lifted ones too.
  in(workspaceIds: readonly WorkspaceId[]): Promise<readonly UsageLimitHold[]>;

  save(hold: UsageLimitHold): Promise<void>;
}
