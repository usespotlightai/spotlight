import type { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface SandboxPlacementsPort {
  idleInPool(poolId: PoolId): Promise<readonly SandboxId[]>;

  unreportedStartedBefore(cutoff: Date): Promise<readonly SandboxId[]>;

  // Also those whose host is back after a sweep missed it.
  liveOnHostsMissedOrSilentSince(cutoff: Date): Promise<readonly SandboxId[]>;

  liveKeysOnHostsHeardAfter(
    workspaceId: WorkspaceId,
    cutoff: Date,
  ): Promise<readonly SandboxKey[]>;
}
