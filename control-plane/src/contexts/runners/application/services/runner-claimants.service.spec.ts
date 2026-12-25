import { RunnerClaimants } from '@runners/application/services/runner-claimants.service';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aPlatformPool,
  aPullPool,
  aPushPool,
  aRunner,
  aTrust,
  STARTED_AT,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunningImage } from '@shared-kernel/domain/value-objects/running-image.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { describe, expect, it, vi } from 'vitest';

const ID = RunnerId.of('pooled_1');

const SOON = new Date(STARTED_AT.getTime() + 1_000);

const claimants = (
  runner: Runner | null,
  known: {
    pool?: RunnerPool | null;
    trust?: RunnerTrust | null;
    platformPoolSet?: boolean;
  } = {},
) =>
  new RunnerClaimants(
    partial<RunnerRepository>({
      find: vi.fn(async () => runner),
    }),
    partial<RunnerPoolRepository>({
      find: vi.fn(async () => known.pool ?? null),
    }),
    partial<RunnerTrustRepository>({
      find: vi.fn(async () => known.trust ?? null),
    }),
    { platformPoolSet: known.platformPoolSet ?? true },
  );

describe('RunnerClaimants', () => {
  it('names the pool a runner came in through by its key', async () => {
    const pool = aPullPool();

    const found = await claimants(aRunner({ through: pool }), {
      pool,
    }).registeredClaimantOf(ID, SOON);

    expect(found?.source).toEqual({
      kind: 'pool',
      key: 'ephemeral',
      platform: false,
    });
  });

  it('names the platform pool as the platform pool', async () => {
    const pool = aPlatformPool();

    const found = await claimants(aRunner({ through: pool, host: null }), {
      pool,
    }).registeredClaimantOf(ID, SOON);

    expect(found?.source).toEqual({
      kind: 'pool',
      key: 'spotlight',
      platform: true,
    });
  });

  it('names the trust a runner came in through by its key', async () => {
    const trust = aTrust();

    const found = await claimants(aRunner({ through: trust }), {
      trust,
    }).registeredClaimantOf(ID, SOON);

    expect(found?.source).toEqual({
      kind: 'trust',
      key: 'cluster',
      platform: false,
    });
  });

  it('offers to keep working copies in the store of the pool or trust the runner came in through, and in Spotlight’s archives once that is gone', async () => {
    const PANDO = WorkingCopyStore.of({ store: 'pando-eu' });
    const pool = aPullPool({ workingCopies: PANDO });
    const trust = aTrust({ workingCopies: PANDO });

    const fromPool = await claimants(aRunner({ through: pool }), {
      pool,
    }).registeredClaimantOf(ID, SOON);
    const fromTrust = await claimants(aRunner({ through: trust }), {
      trust,
    }).registeredClaimantOf(ID, SOON);
    const orphaned = await claimants(
      aRunner({ through: pool }),
    ).registeredClaimantOf(ID, SOON);

    expect(fromPool?.offer.keeps).toEqual(WorkingCopyStoreName.of('pando-eu'));
    expect(fromTrust?.offer.keeps).toEqual(WorkingCopyStoreName.of('pando-eu'));
    expect(orphaned?.offer.keeps).toBeNull();
  });

  it('offers only the image the runner was started in', async () => {
    const widgets = RunnerImage.of('ghcr.io/acme/widgets:1');
    const pool = aPullPool();

    const offer = (
      await claimants(
        aRunner({ through: pool, running: RunningImage.of(widgets, false) }),
        { pool },
      ).registeredClaimantOf(ID, SOON)
    )?.offer;

    expect(offer?.supports(widgets)).toBe(true);
    expect(offer?.supports(null)).toBe(false);
  });

  it('offers the labels of the trust the runner came in through', async () => {
    const trust = aTrust();

    const found = await claimants(aRunner({ through: trust }), {
      trust,
    }).registeredClaimantOf(ID, SOON);

    expect(found?.offer.values).toEqual(['vpc-internal']);
  });

  it('names no source once the pool of the runner is gone', async () => {
    const found = await claimants(aRunner()).registeredClaimantOf(ID, SOON);

    expect(found?.claims).toBe('reserved');
    expect(found?.source).toBeNull();
  });

  it('finds no claimant for a runner that is not alive', async () => {
    expect(await claimants(null).claimantOf(ID, SOON)).toBeNull();
    expect(await claimants(null).registeredClaimantOf(ID, SOON)).toBeNull();
  });

  it('reads no pool and no trust for a claimant on the hot routes, such as a lease renewal', async () => {
    const pools = { find: vi.fn(async () => aPullPool()) };
    const trusts = { find: vi.fn(async () => aTrust()) };
    const found = await new RunnerClaimants(
      partial<RunnerRepository>({
        find: vi.fn(async () => aRunner()),
      }),
      partial<RunnerPoolRepository>(pools),
      partial<RunnerTrustRepository>(trusts),
      { platformPoolSet: true },
    ).claimantOf(ID, SOON);

    expect(found).not.toHaveProperty('source');
    expect(pools.find).not.toHaveBeenCalled();
    expect(trusts.find).not.toHaveBeenCalled();
  });

  it('lets a runner of the platform pool use secrets only while the operator allows it', async () => {
    const refusing = aPlatformPool({ allows: { allowsSecrets: false } });
    const allowing = aPlatformPool({ allows: { allowsSecrets: true } });
    const runner = aRunner({ through: allowing, host: null });

    await expect(
      claimants(runner, { pool: refusing }).mayUseSecrets(ID),
    ).resolves.toBe(false);
    await expect(
      claimants(runner, { pool: allowing }).mayUseSecrets(ID),
    ).resolves.toBe(true);
    await expect(claimants(runner).mayUseSecrets(ID)).resolves.toBe(false);
  });

  it('lets no runner of the platform pool use secrets while the deployment sets no platform provisioner, also one of a pool with a run limit, and leaves the runners of the workspace as they are', async () => {
    const unset = { platformPoolSet: false };

    for (const input of [{}, { maxRuns: 5 }, { disabled: true }]) {
      const pool = aPlatformPool({ ...input, allows: { allowsSecrets: true } });

      await expect(
        claimants(aRunner({ through: pool, host: null }), {
          pool,
          ...unset,
        }).mayUseSecrets(ID),
      ).resolves.toBe(false);
    }

    for (const pool of [aPullPool(), aPushPool()]) {
      await expect(
        claimants(aRunner({ through: pool }), {
          pool,
          ...unset,
        }).mayUseSecrets(ID),
      ).resolves.toBe(true);
    }

    const trust = aTrust();

    await expect(
      claimants(aRunner({ through: trust }), {
        trust,
        ...unset,
      }).mayUseSecrets(ID),
    ).resolves.toBe(true);
  });

  it('lets a runner of a pool or trust of the workspace use secrets, also once that is gone, and an unknown runner none', async () => {
    const pool = aPullPool();
    const trust = aTrust();

    await expect(
      claimants(aRunner({ through: pool }), { pool }).mayUseSecrets(ID),
    ).resolves.toBe(true);
    await expect(
      claimants(aRunner({ through: pool })).mayUseSecrets(ID),
    ).resolves.toBe(true);
    await expect(
      claimants(aRunner({ through: trust }), { trust }).mayUseSecrets(ID),
    ).resolves.toBe(true);
    await expect(claimants(null).mayUseSecrets(ID)).resolves.toBe(false);
  });
});
