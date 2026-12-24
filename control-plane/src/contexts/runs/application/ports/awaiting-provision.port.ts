import type {
  AwaitingRuns,
  ClaimCursor,
} from '@runs/domain/services/claim-order';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const AWAITING_PROVISION = Symbol('AWAITING_PROVISION');

export interface QueueFingerprint {
  readonly runs: string;
  readonly leasedRequesters: string;
}

export interface AwaitingQueue {
  readonly workspaceId: WorkspaceId;
  readonly fingerprint: QueueFingerprint | null;
}

// Queued runs that no runner is reserved for and whose next provision attempt is due, also those that no pool can take.
export interface AwaitingProvisionPort {
  awaiting(
    workspaceId: WorkspaceId,
    now: Date,
    page: {
      readonly after: ClaimCursor | null;
      readonly max: number;
      readonly avoiding: readonly WorkingCopyKey[];
    },
  ): Promise<AwaitingRuns>;

  queuesAwaiting(now: Date): Promise<readonly AwaitingQueue[]>;
}
