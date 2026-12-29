import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import type { HostId } from '@runners/domain/value-objects/host-id.vo';
import type { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface SandboxPlace {
  readonly id: SandboxId;
  readonly workspaceId: WorkspaceId;
}

export interface SandboxRepository {
  add(sandbox: Sandbox): Promise<void>;

  save(sandbox: Sandbox): Promise<void>;

  find(id: SandboxId): Promise<Sandbox | null>;

  // Must lock the sandbox until the outer transaction ends, so that it closes only after its servers are kept.
  findToKeepServers(id: SandboxId): Promise<Sandbox | null>;

  openFor(workspaceId: WorkspaceId, key: SandboxKey): Promise<Sandbox | null>;

  liveByTokenHash(hash: TokenHash): Promise<Sandbox | null>;

  requestedIn(
    workspaceId: WorkspaceId,
    limit: number,
  ): Promise<readonly Sandbox[]>;

  liveOn(hostId: HostId): Promise<readonly Sandbox[]>;

  openWarm(): Promise<readonly Sandbox[]>;

  openWarmIn(workspaceId: WorkspaceId): Promise<readonly Sandbox[]>;

  lostWarmSince(cutoff: Date): Promise<readonly Sandbox[]>;

  buildingBaseNamed(
    workspaceId: WorkspaceId,
    name: SnapshotName,
    store: WorkingCopyStoreName,
  ): Promise<Sandbox | null>;

  basesBuiltAfter(
    workspaceId: WorkspaceId,
    name: SnapshotName,
    store: WorkingCopyStoreName,
    cutoff: Date,
  ): Promise<readonly Sandbox[]>;

  holdingRun(runId: RunId): Promise<readonly Sandbox[]>;

  // These three say where the sandboxes are and not what they hold, so that one that cannot be read holds up no other.
  idleSince(cutoff: Date): Promise<readonly SandboxPlace[]>;

  retiring(): Promise<readonly SandboxPlace[]>;

  withArchiveLeaseRenewedBefore(cutoff: Date): Promise<readonly SandboxPlace[]>;

  purgeGoneBefore(cutoff: Date, max: number): Promise<number>;

  remove(sandbox: Sandbox): Promise<void>;
}
