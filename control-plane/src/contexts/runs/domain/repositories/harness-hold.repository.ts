import type { HarnessHold } from '@runs/domain/aggregates/harness-hold.aggregate';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const HARNESS_HOLD_REPOSITORY = Symbol('HARNESS_HOLD_REPOSITORY');

export interface HarnessHoldRepository {
  find(
    workspaceId: WorkspaceId,
    harness: HarnessId,
  ): Promise<HarnessHold | null>;

  // The holds on the harnesses of a workspace, lifted ones too.
  in(workspaceIds: readonly WorkspaceId[]): Promise<readonly HarnessHold[]>;

  save(hold: HarnessHold): Promise<void>;
}
