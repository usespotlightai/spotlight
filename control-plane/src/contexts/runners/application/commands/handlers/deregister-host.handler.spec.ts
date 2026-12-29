import { DeregisterHostHandler } from '@runners/application/commands/handlers/deregister-host.handler';
import { DeregisterHostCommand } from '@runners/application/commands/host.commands';
import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type { SandboxUpkeepPort } from '@runners/application/ports/sandbox-upkeep.port';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aHost,
  aPullPool,
  aTrust,
  HOST_ID,
  STARTED_AT,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import { RunnerHostVersionConflictError } from '@runners/domain/exceptions/runner-host-version-conflict.error';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { describe, expect, it, vi } from 'vitest';

const deregistering = (
  authenticated: RunnerPool | RunnerTrust | null,
  hostId: string = HOST_ID.value,
) => {
  const error = vi.fn();
  const drainWarmOn = vi.fn<SandboxUpkeepPort['drainWarmOn']>(async () => {});
  const loseAllOn = vi.fn<SandboxUpkeepPort['loseAllOn']>(async () => {});
  const { stored, hosts } = storedHosts(aHost({ through: aPullPool() }));
  const handler = new DeregisterHostHandler(
    {
      authenticate: vi.fn(async () =>
        authenticated
          ? {
              source: CredentialSource.ofId(authenticated.id),
              workspaceId: authenticated.workspaceId,
              offer: RunnerOffer.none(),
              workingCopies: null,
            }
          : null,
      ),
    } satisfies RunnerAuthenticatorPort,
    hosts,
    partial<SandboxUpkeepPort>({ drainWarmOn, loseAllOn }),
    partial<LoggerPort>({ error }),
    partial<ClockPort>({ now: () => STARTED_AT }),
  );

  return {
    stored,
    hosts,
    drainWarmOn,
    loseAllOn,
    error,
    deregister: () =>
      handler.execute(
        new DeregisterHostCommand(
          { bearer: 'pool-token', trust: undefined },
          hostId,
        ),
      ),
  };
};

describe('DeregisterHostHandler', () => {
  it('removes a host that deregisters through the pool or trust it came in through', async () => {
    const { deregister, hosts, stored } = deregistering(aPullPool());

    await expect(deregister()).resolves.toEqual({ outcome: 'deregistered' });
    expect(hosts.remove.mock.calls[0]?.[0].id.equals(HOST_ID)).toBe(true);
    expect(stored.size).toBe(0);
  });

  it('ends the sandboxes of a host after it drained the warm ones, and before it removes the host', async () => {
    const { deregister, hosts, drainWarmOn, loseAllOn } =
      deregistering(aPullPool());

    await deregister();

    expect(drainWarmOn).toHaveBeenCalledWith(HOST_ID);
    expect(loseAllOn).toHaveBeenCalledWith(HOST_ID, STARTED_AT);
    expect(drainWarmOn.mock.invocationCallOrder[0]).toBeLessThan(
      loseAllOn.mock.invocationCallOrder[0] ?? 0,
    );
    expect(loseAllOn.mock.invocationCallOrder[0]).toBeLessThan(
      hosts.remove.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('removes a host whose sandboxes it could not end, and logs why', async () => {
    const { deregister, stored, loseAllOn, error } = deregistering(aPullPool());
    const failure = new Error('database down');
    loseAllOn.mockRejectedValueOnce(failure);

    await expect(deregister()).resolves.toEqual({ outcome: 'deregistered' });
    expect(stored.size).toBe(0);
    expect(error).toHaveBeenCalledWith(
      { err: failure, hostId: HOST_ID.value },
      'Ending the sandboxes of a host that signed off',
    );
  });

  it('removes a host whose warm sandboxes it could not drain, and logs why', async () => {
    const { deregister, stored, drainWarmOn, loseAllOn, error } =
      deregistering(aPullPool());
    const failure = new Error('database down');
    drainWarmOn.mockRejectedValueOnce(failure);

    await expect(deregister()).resolves.toEqual({ outcome: 'deregistered' });
    expect(stored.size).toBe(0);
    expect(error).toHaveBeenCalledWith(
      { err: failure, hostId: HOST_ID.value },
      'Draining the warm sandboxes of a host that signed off',
    );
    expect(loseAllOn).toHaveBeenCalled();
  });

  it('removes nothing of a host served through another pool or trust, yet lets it deregister', async () => {
    const { deregister, hosts, drainWarmOn, loseAllOn } =
      deregistering(aTrust());

    await expect(deregister()).resolves.toEqual({ outcome: 'deregistered' });
    expect(drainWarmOn).not.toHaveBeenCalled();
    expect(loseAllOn).not.toHaveBeenCalled();
    expect(hosts.remove).not.toHaveBeenCalled();
  });

  it('removes a host that sent a heartbeat again while it deregistered', async () => {
    const { deregister, hosts, stored } = deregistering(aPullPool());
    hosts.remove.mockImplementationOnce(async () => {
      throw new RunnerHostVersionConflictError(HOST_ID.value);
    });

    await expect(deregister()).resolves.toEqual({ outcome: 'deregistered' });
    expect(hosts.remove).toHaveBeenCalledTimes(2);
    expect(stored.size).toBe(0);
  });

  it('deregisters when the host was removed while it deregistered', async () => {
    const { deregister, hosts, stored } = deregistering(aPullPool());
    hosts.remove.mockImplementationOnce(async () => {
      stored.clear();
      throw new RunnerHostVersionConflictError(HOST_ID.value);
    });

    await expect(deregister()).resolves.toEqual({ outcome: 'deregistered' });
    expect(hosts.remove).toHaveBeenCalledTimes(1);
  });

  it('deregisters and changes nothing when the host is already removed', async () => {
    const { deregister, hosts, stored } = deregistering(aPullPool());
    stored.clear();

    await expect(deregister()).resolves.toEqual({ outcome: 'deregistered' });
    expect(hosts.remove).not.toHaveBeenCalled();
  });

  it('refuses a host whose id cannot be one, and removes nothing', async () => {
    const { deregister, hosts } = deregistering(aPullPool(), 'no host id');

    await expect(deregister()).rejects.toThrow(ApplicationError);
    expect(hosts.remove).not.toHaveBeenCalled();
  });

  it('does not accept a host no pool or trust accepts', async () => {
    const { deregister, hosts } = deregistering(null);

    await expect(deregister()).resolves.toEqual({ outcome: 'unauthorized' });
    expect(hosts.remove).not.toHaveBeenCalled();
  });
});
