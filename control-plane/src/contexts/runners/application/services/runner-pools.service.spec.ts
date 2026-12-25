import type {
  AuthenticatedHost,
  RunnerAuthenticatorPort,
} from '@runners/application/ports/runner-authenticator.port';
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import { FullPools } from '@runners/application/services/full-pools';
import { RunnerPools } from '@runners/application/services/runner-pools.service';
import { UnreadyImages } from '@runners/application/services/unready-images';
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aPlatformPool,
  aPullPool,
  aPushPool,
  aRunner,
  aTrust,
  POOL_ID,
  storedHosts,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import {
  aNamedHost,
  minutesAfter,
} from '@runners/domain/services/host-outages.fake-spec';
import { EgressId } from '@runners/domain/value-objects/egress-id.vo';
import { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const NOW = new Date('2026-09-24T10:00:00.000Z');

const pooling = (
  authenticated: AuthenticatedHost | null,
  stored: {
    pool?: RunnerPool | null;
    alive?: readonly Runner[];
    idleSandboxes?: readonly SandboxId[];
    provisioning?: readonly RunnerPool[];
    trusts?: readonly RunnerTrust[];
    platform?: boolean;
    platformPool?: boolean;
    platformImages?: readonly RunnerImage[] | null;
    hosts?: readonly RunnerHost[];
    now?: Date;
  } = {},
) => {
  const authenticate = vi.fn(async () => authenticated);
  const find = vi.fn(async () =>
    stored.pool === undefined ? aPullPool({ maxRuns: 2 }) : stored.pool,
  );

  const inWorkspaces = vi.fn(async () => stored.provisioning ?? []);

  const fullPools = new FullPools();
  const unreadyImages = new UnreadyImages();
  const pools = new RunnerPools(
    partial<RunnerPoolRepository>({ find, inWorkspaces }),
    partial<RunnerTrustRepository>({
      inWorkspaces: vi.fn(async () => stored.trusts ?? []),
    }),
    partial<RunnerRepository>({
      aliveIn: vi.fn(async () => stored.alive ?? []),
    }),
    partial<SandboxPlacementsPort>({
      idleInPool: vi.fn(async () => stored.idleSandboxes ?? []),
    }),
    { authenticate } satisfies RunnerAuthenticatorPort,
    {
      platformEgressSet: stored.platform ?? true,
      platformPoolSet: stored.platformPool ?? true,
      platformImages: stored.platformImages ?? null,
    },
    storedHosts(...(stored.hosts ?? [])).hosts,
    { now: () => stored.now ?? NOW, sleep: async () => {} },
    fullPools,
    unreadyImages,
  );

  return { pools, authenticate, find, inWorkspaces, fullPools, unreadyImages };
};

const THROUGH_POOL: AuthenticatedHost = {
  source: { kind: 'pool', id: POOL_ID.value },
  workspaceId: WORKSPACE,
  offer: RunnerOffer.none(),
  workingCopies: null,
};

describe('RunnerPools', () => {
  describe('the pool a token pulls with', () => {
    it('answers the pool the authenticator accepts the token for, at work', async () => {
      const { pools, authenticate } = pooling(THROUGH_POOL);

      await expect(
        pools.pulledWith('pool-token', POOL_ID.value),
      ).resolves.toEqual({
        poolId: POOL_ID.value,
        workspaceId: WORKSPACE,
        key: 'ephemeral',
        labels: expect.objectContaining({ values: ['linux'] }) as unknown,
        egress: false,
        platform: false,
        images: null,
        allowsSecrets: true,
        allowsReviewWork: true,
      });
      expect(authenticate).toHaveBeenCalledWith({
        bearer: 'pool-token',
        trust: undefined,
      });
    });

    it('answers no pool for another pool than the token’s own', async () => {
      const { pools, find } = pooling(THROUGH_POOL);

      await expect(
        pools.pulledWith('pool-token', 'pool_2'),
      ).resolves.toBeNull();
      expect(find).not.toHaveBeenCalled();
    });

    it('answers no pool where the authenticator accepts nothing', async () => {
      const { pools, find } = pooling(null);

      await expect(
        pools.pulledWith('stolen', POOL_ID.value),
      ).resolves.toBeNull();
      expect(find).not.toHaveBeenCalled();
    });

    it('answers no pool for a credential source that is a trust', async () => {
      const { pools, find } = pooling({
        source: { kind: 'trust', id: 'trust_1' },
        workspaceId: WORKSPACE,
        offer: RunnerOffer.none(),
        workingCopies: null,
      });

      await expect(
        pools.pulledWith('workload-token', 'trust_1'),
      ).resolves.toBeNull();
      expect(find).not.toHaveBeenCalled();
    });
  });

  describe('the pools that provision, and what hosts take', () => {
    const PLATFORM = EgressReference.platform();
    const NAMED = EgressReference.to(EgressId.of('egress_1'));

    it('reads the pools and trusts of the workspaces it is given, once', async () => {
      const { pools, inWorkspaces } = pooling(null, {
        provisioning: [aPushPool()],
      });

      await pools.offersIn([WORKSPACE]);

      expect(inWorkspaces).toHaveBeenCalledExactlyOnceWith([WORKSPACE]);
    });

    it('says of each pool whether it names an egress', async () => {
      const { pools } = pooling(null, {
        provisioning: [
          aPushPool({ egress: PLATFORM }),
          aPushPool({ egress: NAMED }),
          aPushPool(),
        ],
      });

      expect((await pools.offersIn([WORKSPACE])).pools).toEqual([
        expect.objectContaining({ egress: true }),
        expect.objectContaining({ egress: true }),
        expect.objectContaining({ egress: false }),
      ]);
    });

    it('counts the platform egress only where the deployment has one', async () => {
      const { pools } = pooling(null, {
        provisioning: [
          aPushPool({ egress: PLATFORM }),
          aPushPool({ egress: NAMED }),
        ],
        platform: false,
      });

      expect((await pools.offersIn([WORKSPACE])).pools).toEqual([
        expect.objectContaining({ egress: false }),
        expect.objectContaining({ egress: true }),
      ]);
    });

    it('marks the platform pool, and says what work the operator allows it', async () => {
      const { pools } = pooling(null, {
        provisioning: [
          aPushPool(),
          aPlatformPool({
            egress: PLATFORM,
            allows: { allowsSecrets: true, allowsReviewWork: true },
          }),
        ],
      });

      expect((await pools.offersIn([WORKSPACE])).pools).toEqual([
        expect.objectContaining({
          key: 'sandboxes',
          platform: false,
          allowsSecrets: true,
          allowsReviewWork: true,
        }),
        expect.objectContaining({
          key: 'spotlight',
          platform: true,
          egress: true,
          allowsSecrets: true,
          allowsReviewWork: true,
        }),
      ]);
    });

    it('offers the platform pool with the images the deployment names, and a pool of the workspace with any image', async () => {
      const images = [RunnerImage.of('ghcr.io/acme/runner:main')];
      const { pools } = pooling(null, {
        provisioning: [aPushPool(), aPlatformPool()],
        platformImages: images,
      });

      expect(
        (await pools.offersIn([WORKSPACE])).pools.map((each) => each.images),
      ).toEqual([null, images]);
    });

    it('offers the platform pool with its egress, yet refusing secrets and review work until the operator allows them for the workspace', async () => {
      const { pools } = pooling(null, {
        provisioning: [aPlatformPool({ egress: PLATFORM })],
      });

      expect((await pools.offersIn([WORKSPACE])).pools).toEqual([
        expect.objectContaining({
          key: 'spotlight',
          egress: true,
          allowsSecrets: false,
          allowsReviewWork: false,
        }),
      ]);
    });

    it('offers no pull pool as a pool, and says what the hosts of the pull pools and trusts can take, naming no pool', async () => {
      const { pools } = pooling(null, {
        provisioning: [aPullPool(), aPushPool(), aPlatformPool()],
        trusts: [aTrust()],
      });

      const offers = await pools.offersIn([WORKSPACE]);

      expect(offers.pools.map((each) => each.key)).toEqual([
        'sandboxes',
        'spotlight',
      ]);
      expect(offers.hostOffers.map((each) => each.labels.values)).toEqual([
        ['linux'],
        ['vpc-internal'],
      ]);
      expect(offers.hostOffers.every((each) => each.egress)).toBe(true);
      expect(offers.hostOffers.every((each) => !('poolId' in each))).toBe(true);
    });

    it('offers the hosts of a workspace for work with secrets and for review work', async () => {
      const { pools } = pooling(null, {
        provisioning: [aPullPool()],
        trusts: [aTrust()],
      });

      const offers = await pools.offersIn([WORKSPACE]);

      expect(
        offers.hostOffers.map(({ allowsSecrets, allowsReviewWork }) => ({
          allowsSecrets,
          allowsReviewWork,
        })),
      ).toEqual([
        { allowsSecrets: true, allowsReviewWork: true },
        { allowsSecrets: true, allowsReviewWork: true },
      ]);
    });

    it('says which host offers have no host that reports in, naming their hosts and when they were last heard from', async () => {
      const trust = aTrust();
      const { pools } = pooling(null, {
        provisioning: [aPullPool()],
        trusts: [trust],
        hosts: [
          aNamedHost('dev-host'),
          aNamedHost('gh-host', { through: trust, lastAt: 30 }),
        ],
        now: minutesAfter(30),
      });

      expect(
        (await pools.offersIn([WORKSPACE])).hostOffers.map(
          (each) => each.quiet,
        ),
      ).toEqual([{ hosts: ['dev-host'], since: minutesAfter(0) }, null]);
    });

    it('says the default image of each online host, and nothing of one that is offline', async () => {
      const trust = aTrust();
      const { pools } = pooling(null, {
        provisioning: [aPullPool()],
        trusts: [trust],
        hosts: [
          aNamedHost('dev-host'),
          aNamedHost('gh-host', { through: trust, lastAt: 30 }),
          aNamedHost('ci-host', { through: trust, lastAt: 30, images: [] }),
        ],
        now: minutesAfter(30),
      });

      expect(
        (await pools.offersIn([WORKSPACE])).hostOffers.map(
          (each) => each.defaultImages,
        ),
      ).toEqual([
        [],
        [
          { state: 'ready', harnesses: [HarnessId.of('claude-code')] },
          { state: 'unknown' },
        ],
      ]);
    });

    it('counts a pull pool with no host as quiet, as nothing can take its work', async () => {
      const { pools } = pooling(null, { provisioning: [aPullPool()] });

      expect(
        (await pools.offersIn([WORKSPACE])).hostOffers.map(
          (each) => each.quiet,
        ),
      ).toEqual([{ hosts: [], since: null }]);
    });

    it('keeps a disabled platform pool apart from the pools it can ask, without its id, with what it could take', async () => {
      const images = [RunnerImage.of('ghcr.io/acme/runner:main')];
      const { pools } = pooling(null, {
        provisioning: [
          aPushPool(),
          aPlatformPool({ disabled: true, egress: PLATFORM, labels: ['gpu'] }),
        ],
        platformImages: images,
      });

      const offers = await pools.offersIn([WORKSPACE]);

      expect(offers.pools.map((each) => each.key)).toEqual(['sandboxes']);
      expect(offers.disabledPlatformPools).toEqual([
        {
          workspaceId: WORKSPACE,
          labels: RunnerOffer.of(['gpu']),
          egress: true,
          images,
          allowsSecrets: false,
          allowsReviewWork: false,
        },
      ]);
    });

    it('names no disabled platform pool while it is enabled, or while the deployment sets no platform provisioner', async () => {
      const enabled = pooling(null, { provisioning: [aPlatformPool()] });
      const unset = pooling(null, {
        provisioning: [aPlatformPool({ disabled: true })],
        platformPool: false,
      });

      for (const { pools } of [enabled, unset]) {
        expect(
          (await pools.offersIn([WORKSPACE])).disabledPlatformPools,
        ).toEqual([]);
      }
    });

    it('leaves out the platform pool while the deployment sets no platform provisioner', async () => {
      const { pools } = pooling(null, {
        provisioning: [aPushPool(), aPlatformPool()],
        platformPool: false,
      });

      expect((await pools.offersIn([WORKSPACE])).pools).toEqual([
        expect.objectContaining({ key: 'sandboxes' }),
      ]);
    });
  });

  describe('the room a pool has left', () => {
    it('is what maxRuns leaves beside the runners that are alive in it', async () => {
      const { pools } = pooling(null, { alive: [aRunner()] });

      await expect(pools.roomIn(POOL_ID.value, NOW)).resolves.toBe(1);
    });

    it('counts a live sandbox no run is in against maxRuns, as starting a runner does', async () => {
      const { pools } = pooling(null, {
        alive: [aRunner()],
        idleSandboxes: [SandboxId.of('sandbox_1')],
      });

      await expect(pools.roomIn(POOL_ID.value, NOW)).resolves.toBe(0);
      await expect(pools.running(POOL_ID.value, NOW)).resolves.toBe(1);
    });

    it('counts an idle sandbox once while a runner waits to enter it', async () => {
      const { pools } = pooling(null, {
        alive: [aRunner({ enters: 'sandbox_1' })],
        idleSandboxes: [SandboxId.of('sandbox_1')],
      });

      await expect(pools.roomIn(POOL_ID.value, NOW)).resolves.toBe(1);
      await expect(pools.running(POOL_ID.value, NOW)).resolves.toBe(1);
    });

    it('is unbounded for a pool without maxRuns', async () => {
      const { pools } = pooling(null, {
        pool: aPullPool(),
        alive: [aRunner(), aRunner({ id: 'pooled_2' })],
      });

      await expect(pools.roomIn(POOL_ID.value, NOW)).resolves.toBeNull();
    });

    it('is none while the pool waits out a 429, and back after', async () => {
      const { pools, fullPools } = pooling(null, { pool: aPushPool() });
      fullPools.noteFull(POOL_ID.value, {
        calledAt: NOW,
        answeredAt: NOW,
        retryAfterMs: 10_000,
      });

      await expect(pools.roomIn(POOL_ID.value, NOW)).resolves.toBe(0);
      await expect(
        pools.roomIn(POOL_ID.value, new Date(NOW.getTime() + 10_000)),
      ).resolves.toBeNull();
    });

    it('is there while the pool is not ready for one image, with none for that image', async () => {
      const { pools, unreadyImages } = pooling(null, { pool: aPushPool() });
      const image = RunnerImage.of('ghcr.io/acme/widgets:1');
      unreadyImages.noteNotReady(POOL_ID.value, image, {
        calledAt: NOW,
        answeredAt: NOW,
        retryAfterMs: 10_000,
      });

      await expect(pools.roomIn(POOL_ID.value, NOW)).resolves.toBeNull();
      expect(pools.imageRoomsIn(POOL_ID.value, NOW)).toEqual([
        { image, left: 0 },
      ]);
    });

    it('is none for a pool that is gone or deleted', async () => {
      await expect(
        pooling(null, { pool: null }).pools.roomIn(POOL_ID.value, NOW),
      ).resolves.toBe(0);
      await expect(
        pooling(null, {
          pool: aPullPool().delete(changeActorIn()),
        }).pools.roomIn(POOL_ID.value, NOW),
      ).resolves.toBe(0);
    });
  });
});
