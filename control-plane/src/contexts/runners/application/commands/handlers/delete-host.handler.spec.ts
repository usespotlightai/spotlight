import type {
  TokenScopeName,
  WorkspaceAccessPort,
  WorkspacePermissions,
} from '@identity/application/ports/workspace-access.port';
import { DeleteHostHandler } from '@runners/application/commands/handlers/delete-host.handler';
import { DeleteHostCommand } from '@runners/application/commands/host.commands';
import { HostOutage } from '@runners/domain/aggregates/host-outage.aggregate';
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import {
  aHost,
  aTrust,
  HOST_ID,
  POOL_ID,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { HostOutageVersionConflictError } from '@runners/domain/exceptions/host-outage-version-conflict.error';
import { RunnerHostVersionConflictError } from '@runners/domain/exceptions/runner-host-version-conflict.error';
import type { HostOutageRepository } from '@runners/domain/repositories/host-outage.repository';
import {
  aNamedHost,
  minutesAfter,
} from '@runners/domain/services/host-outages.fake-spec';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { HostOutageId } from '@runners/domain/value-objects/host-outage-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const SOURCE = CredentialSource.ofId(POOL_ID);

const anOutage = (source = SOURCE): HostOutage => {
  const outage = HostOutage.raise({
    id: HostOutageId.of('outage_1'),
    workspaceId: aHost().workspaceId,
    outage: { source, hosts: ['dev-host'], since: minutesAfter(0) },
    sourceKey: 'ephemeral',
    at: minutesAfter(2),
  });
  outage.pullEvents();

  return outage;
};

const forgetting = (
  permissions: Partial<WorkspacePermissions> | null = {
    slug: 'acme',
    scopes: new Set(['runners'] as const),
  },
  input: {
    readonly known?: readonly RunnerHost[];
    readonly outage?: HostOutage | null;
    // What another request does until the lock is held.
    readonly meanwhile?: (stored: Map<string, RunnerHost>) => void;
  } = {},
) => {
  const known = input.known ?? [aHost()];
  const host = known[0] ?? aHost();
  const { stored, hosts } = storedHosts(...known);
  const outages = { open: input.outage ?? null };
  const ended: DomainEvent[] = [];
  const locked: CredentialSource[] = [];
  const remove = vi.fn(async (outage: HostOutage) => {
    outages.open = null;
    ended.push(...outage.pullEvents());
  });
  const handler = new DeleteHostHandler(
    partial<WorkspaceAccessPort>({
      permissionsIn: vi.fn(async () =>
        permissions === null
          ? null
          : {
              workspaceId: host.workspaceId,
              slug: '',
              plans: false,
              configures: false,
              scopes: new Set<TokenScopeName>(),
              isAdmin: false,
              ...permissions,
            },
      ),
    }),
    hosts,
    partial<HostOutageRepository>({
      ofSource: async (source) =>
        outages.open?.source.equals(source) ? outages.open : null,
      remove,
    }),
    {
      holding: async (source, work) => {
        locked.push(source);
        input.meanwhile?.(stored);
        return work();
      },
    },
    { now: () => minutesAfter(30), sleep: async () => {} },
  );

  return {
    stored,
    hosts,
    outages,
    ended,
    locked,
    remove,
    forget: (hostId = host.id.value) =>
      handler.execute(
        new DeleteHostCommand('acme', hostId, actorFor().principal),
      ),
  };
};

describe('DeleteHostHandler', () => {
  it('deletes a host of the workspace for someone who manages runners', async () => {
    const { forget, stored } = forgetting();

    await expect(forget()).resolves.toEqual({ outcome: 'deleted' });
    expect(stored.size).toBe(0);
  });

  it('deletes a host that reported again while it was deleted', async () => {
    const { forget, hosts, stored } = forgetting();
    hosts.remove.mockImplementationOnce(async () => {
      throw new RunnerHostVersionConflictError(HOST_ID.value);
    });

    await expect(forget()).resolves.toEqual({ outcome: 'deleted' });
    expect(hosts.remove).toHaveBeenCalledTimes(2);
    expect(stored.size).toBe(0);
  });

  it('refuses someone who does not manage runners', async () => {
    const { forget, hosts } = forgetting({
      slug: 'acme',
      scopes: new Set(),
    });

    await expect(forget()).resolves.toEqual({
      outcome: 'forbidden',
      act: 'runners',
    });
    expect(hosts.remove).not.toHaveBeenCalled();
  });

  it('finds no host of another workspace', async () => {
    const { forget, hosts } = forgetting({
      slug: 'other',
      scopes: new Set(['runners'] as const),
    });

    await expect(forget()).resolves.toBeNull();
    expect(hosts.remove).not.toHaveBeenCalled();
  });

  it('finds no host for someone outside its workspace', async () => {
    await expect(forgetting(null).forget()).resolves.toBeNull();
  });

  it('finds no host it never heard from', async () => {
    await expect(
      forgetting().forget('01J8ZQ4Y7N3K5V2W9X6RTBHCDF'),
    ).resolves.toBeNull();
  });

  it('ends the outage of the pool once a person deletes its last host', async () => {
    const devHost = aNamedHost('dev-host');
    const { forget, outages, ended } = forgetting(undefined, {
      known: [devHost],
      outage: anOutage(),
    });

    await expect(forget(devHost.id.value)).resolves.toEqual({
      outcome: 'deleted',
    });
    expect(outages.open).toBeNull();
    expect(ended).toEqual([
      expect.objectContaining({
        kind: 'host-outage.ended',
        at: minutesAfter(30),
      }),
    ]);
  });

  it('keeps the outage while another quiet host of the pool is left', async () => {
    const devHost = aNamedHost('dev-host');
    const { forget, outages, remove } = forgetting(undefined, {
      known: [devHost, aNamedHost('spare-host')],
      outage: anOutage(),
    });

    await forget(devHost.id.value);

    expect(outages.open).not.toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });

  it('deletes the last host when a sweep ended its outage meanwhile', async () => {
    const devHost = aNamedHost('dev-host');
    const { forget, stored, remove } = forgetting(undefined, {
      known: [devHost],
      outage: anOutage(),
    });
    remove.mockImplementationOnce(async () => {
      throw new HostOutageVersionConflictError(SOURCE.id);
    });

    await expect(forget(devHost.id.value)).resolves.toEqual({
      outcome: 'deleted',
    });
    expect(stored.size).toBe(0);
  });

  it('fails when the outage cannot be ended, unless a sweep ended it already', async () => {
    const devHost = aNamedHost('dev-host');
    const { forget, remove } = forgetting(undefined, {
      known: [devHost],
      outage: anOutage(),
    });
    remove.mockRejectedValueOnce(new Error('down'));

    await expect(forget(devHost.id.value)).rejects.toThrow('down');
  });

  it('deletes a host that moves meanwhile from the pool or trust it moved to, and ends the outage there', async () => {
    const devHost = aNamedHost('dev-host');
    const moved = aNamedHost('dev-host', { through: aTrust() });
    const { forget, stored, outages, locked } = forgetting(undefined, {
      known: [devHost],
      outage: anOutage(moved.source),
      meanwhile: (hosts) => hosts.set(moved.id.value, moved),
    });

    await expect(forget(devHost.id.value)).resolves.toEqual({
      outcome: 'deleted',
    });
    expect(stored.size).toBe(0);
    expect(outages.open).toBeNull();
    expect(locked).toEqual([devHost.source, moved.source]);
  });
});
