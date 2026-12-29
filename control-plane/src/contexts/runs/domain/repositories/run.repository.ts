import type { Run } from '@runs/domain/aggregates/run.aggregate';
import type {
  ClaimCursor,
  QueuedRuns,
} from '@runs/domain/services/claim-order';
import type { Claimant } from '@runs/domain/value-objects/claimant';
import type { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const RUN_REPOSITORY = Symbol('RUN_REPOSITORY');

export interface RunPlace {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
}

export interface RunRepository {
  add(run: Run): Promise<void>;

  claimCandidates(
    by: Claimant,
    now: Date,
    page: { readonly max: number; readonly after: ClaimCursor | null },
  ): Promise<QueuedRuns>;

  leasedAmong(
    requesters: readonly RunRequester[],
  ): Promise<readonly RunRequester[]>;

  findById(id: RunId): Promise<Run | null>;

  // Until the transaction ends, no other one changes the run or locks it this way. Each waits for its turn.
  findLocked(id: RunId): Promise<Run | null>;

  newestWithKey(
    workspaceId: WorkspaceId,
    key: WorkingCopyKey,
  ): Promise<Run | null>;

  queuedWithKey(
    workspaceId: WorkspaceId,
    key: WorkingCopyKey,
  ): Promise<readonly Run[]>;

  queuedFollowingStores(
    workspaceId: WorkspaceId,
    onLine: LineId | null,
  ): Promise<readonly Run[]>;

  queuedOnHarnesses(
    workspaceId: WorkspaceId,
    harnesses: readonly HarnessId[],
  ): Promise<readonly Run[]>;

  queuedFirstRuns(
    workspaceId: WorkspaceId,
    page: {
      readonly lines: readonly LineId[];
      readonly avoiding: readonly WorkingCopyKey[];
      readonly queuedSince: Date;
    },
  ): Promise<QueuedRuns>;

  // Where they are and not what they hold, so that one that cannot be read holds up no other.
  expiredLeases(now: Date): Promise<readonly RunPlace[]>;

  claimedBy(runner: RunnerId): Promise<readonly Run[]>;

  reservedFor(runner: RunnerId): Promise<Run | null>;

  withExpiredReservations(now: Date): Promise<readonly RunPlace[]>;

  save(run: Run): Promise<void>;
}
