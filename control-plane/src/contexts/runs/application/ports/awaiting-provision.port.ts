import type {
  AwaitingRuns,
  ClaimCursor,
} from '@runs/domain/services/claim-order';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const AWAITING_PROVISION = Symbol('AWAITING_PROVISION');

// Queued runs that no runner is reserved for, and that Spotlight can provision a runner for now.
export interface AwaitingProvisionPort {
  awaiting(
    workspaceId: WorkspaceId,
    now: Date,
    page: {
      readonly after: ClaimCursor | null;
      readonly max: number;
      readonly withSecrets: boolean;
      readonly avoiding: readonly WorkingCopyKey[];
    },
  ): Promise<AwaitingRuns>;

  workspacesAwaiting(now: Date): Promise<readonly WorkspaceId[]>;
}
