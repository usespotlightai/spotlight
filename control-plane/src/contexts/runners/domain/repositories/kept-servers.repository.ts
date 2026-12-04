import type { KeptServers } from '@runners/domain/aggregates/kept-servers.aggregate';
import type { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface KeptServersRepository {
  find(workspaceId: WorkspaceId, key: SandboxKey): Promise<KeptServers | null>;

  add(servers: KeptServers): Promise<void>;

  save(servers: KeptServers): Promise<void>;

  remove(servers: KeptServers): Promise<void>;
}
