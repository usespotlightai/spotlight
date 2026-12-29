import { KeptServers } from '@runners/domain/aggregates/kept-servers.aggregate';
import { KeptServersVersionConflictError } from '@runners/domain/exceptions/kept-servers-version-conflict.error';
import type { KeptServersRepository } from '@runners/domain/repositories/kept-servers.repository';
import type { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { type Mocked, vi } from 'vitest';

const nameOf = (workspaceId: WorkspaceId, key: SandboxKey): string =>
  `${workspaceId.value} ${key.value}`;

const savedAs = (kept: KeptServers, version: number): KeptServers =>
  KeptServers.rehydrate({
    workspaceId: kept.workspaceId,
    key: kept.key,
    servers: kept.servers,
    version,
  });

export const storedKeptServers = (): Mocked<KeptServersRepository> => {
  const stored = new Map<string, KeptServers>();
  const changing = (kept: KeptServers): string => {
    const name = nameOf(kept.workspaceId, kept.key);

    if (stored.get(name)?.version !== kept.version) {
      throw new KeptServersVersionConflictError(kept.key.value);
    }

    return name;
  };

  return {
    find: vi.fn(async (workspaceId: WorkspaceId, key: SandboxKey) => {
      const found = stored.get(nameOf(workspaceId, key));

      return found ? savedAs(found, found.version) : null;
    }),
    add: vi.fn(async (kept: KeptServers) => {
      const name = nameOf(kept.workspaceId, kept.key);

      if (stored.has(name)) {
        throw new KeptServersVersionConflictError(kept.key.value);
      }
      stored.set(name, savedAs(kept, kept.version));
    }),
    save: vi.fn(async (kept: KeptServers) => {
      stored.set(changing(kept), savedAs(kept, kept.version + 1));
    }),
    remove: vi.fn(async (kept: KeptServers) => {
      stored.delete(changing(kept));
    }),
  };
};
