import { RunnerReadiness } from '@runners/application/services/runner-readiness.service';
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aHost,
  aPlatformPool,
  aPushPool,
  aTrust,
  STARTED_AT,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const DAY = 24 * 60 * 60_000;

const readiness = (
  input: {
    pools?: RunnerPool[];
    hosts?: RunnerHost[];
    trusts?: RunnerTrust[];
    now?: Date;
    platformPoolSet?: boolean;
    platformPoolStartsDisabled?: boolean;
    platformPoolSelfService?: boolean;
  } = {},
) => {
  const pools = partial<RunnerPoolRepository>({
    inWorkspace: vi.fn(async () => input.pools ?? []),
  });
  const hosts = partial<RunnerHostRepository>({
    inWorkspace: vi.fn(async () => input.hosts ?? []),
  });

  return {
    pools,
    hosts,
    readiness: new RunnerReadiness(
      pools,
      hosts,
      partial<RunnerTrustRepository>({
        inWorkspace: async () => input.trusts ?? [],
      }),
      { now: () => input.now ?? STARTED_AT, sleep: async () => {} },
      {
        platformPoolSet: input.platformPoolSet ?? false,
        platformPoolStartsDisabled: input.platformPoolStartsDisabled ?? false,
        platformPoolStartsAllowingSecrets: true,
        platformPoolEgressSet: true,
        platformPoolSelfService: input.platformPoolSelfService ?? false,
        platformEgressSet: true,
      },
    ),
  };
};

describe('RunnerReadiness', () => {
  it.each([true, false])(
    'passes on whether a workspace turns the platform pool on itself: %s',
    (platformPoolSelfService) => {
      expect(
        readiness({
          platformPoolSelfService,
        }).readiness.platformPoolSelfService(),
      ).toBe(platformPoolSelfService);
    },
  );

  it('asks the domain about the pools and hosts of the workspace', async () => {
    const {
      readiness: ready,
      pools,
      hosts,
    } = readiness({
      pools: [aPushPool()],
    });

    await expect(ready.readyToRun(WORKSPACE)).resolves.toBe(true);
    expect(pools.inWorkspace).toHaveBeenCalledWith(WORKSPACE);
    expect(hosts.inWorkspace).toHaveBeenCalledWith(WORKSPACE);
  });

  it('loads the hosts only once the pools are in, since a transaction holds one pg client', async () => {
    const { readiness: ready, pools, hosts } = readiness();
    let poolsIn = false;

    vi.mocked(pools.inWorkspace).mockImplementation(async () => {
      await Promise.resolve();
      poolsIn = true;

      return [];
    });
    vi.mocked(hosts.inWorkspace).mockImplementation(async () => {
      expect(poolsIn).toBe(true);

      return [];
    });

    await ready.readyToRun(WORKSPACE);

    expect(hosts.inWorkspace).toHaveBeenCalledOnce();
  });

  it('says that runs that use secrets wait for the operator while the workspace has only the platform pool', async () => {
    const pools = [aPlatformPool()];

    await expect(
      readiness({
        pools,
        platformPoolSet: true,
      }).readiness.secretsWaitForTheOperator(WORKSPACE),
    ).resolves.toBe(true);
    await expect(
      readiness({
        pools,
        trusts: [aTrust()],
        platformPoolSet: true,
      }).readiness.secretsWaitForTheOperator(WORKSPACE),
    ).resolves.toBe(false);
  });

  it('judges a host by the time now', async () => {
    await expect(
      readiness({ hosts: [aHost()] }).readiness.readyToRun(WORKSPACE),
    ).resolves.toBe(true);
    await expect(
      readiness({
        hosts: [aHost()],
        now: new Date(STARTED_AT.getTime() + DAY),
      }).readiness.readyToRun(WORKSPACE),
    ).resolves.toBe(false);
  });

  it('counts the platform pool only while the deployment sets its provisioner', async () => {
    await expect(
      readiness({ pools: [aPlatformPool()] }).readiness.readyToRun(WORKSPACE),
    ).resolves.toBe(false);
    await expect(
      readiness({
        pools: [aPlatformPool()],
        platformPoolSet: true,
      }).readiness.readyToRun(WORKSPACE),
    ).resolves.toBe(true);
    await expect(
      readiness({ platformPoolSet: true }).readiness.hasPlatformRunners(
        WORKSPACE,
      ),
    ).resolves.toBe(true);
    await expect(
      readiness({
        platformPoolSet: true,
        platformPoolStartsDisabled: true,
      }).readiness.hasPlatformRunners(WORKSPACE),
    ).resolves.toBe(false);
    await expect(
      readiness({ platformPoolSet: true }).readiness.platformPoolInjectsSecrets(
        WORKSPACE,
      ),
    ).resolves.toBe(true);
  });
});
