import { MIN_HOST_RELEASE } from '@runners/application/contracts/least-host-release.contract';
import type { PlatformEgressSettings } from '@runners/application/ports/platform-egress-settings.port';
import type { PlatformPoolSettings } from '@runners/application/ports/platform-pool-settings.port';
import type {
  ProvisionAnswer,
  ProvisionCall,
  ProvisionCallsPort,
} from '@runners/application/ports/provision-calls.port';
import type { ProvisionSecretsPort } from '@runners/application/ports/provision-secrets.port';
import { FullPools } from '@runners/application/services/full-pools';
import { Runners } from '@runners/application/services/runners.service';
import { UnreadyImages } from '@runners/application/services/unready-images';
import type { Egress } from '@runners/domain/aggregates/egress.aggregate';
import {
  anEgress,
  EGRESS_ID,
} from '@runners/domain/aggregates/egress.fake-spec';
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aHost,
  aPlatformPool,
  aPullPool,
  aPushPool,
  aRunner,
  aTrust,
  HOST_ID,
  hashOf,
  POOL_ID,
  STARTED_AT,
  secretOf,
  storedHosts,
  TRUST_ID,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  aSandbox,
  storedSandboxes,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { ProvisionSecretDecryptionFailedError } from '@runners/domain/exceptions/provision-secret-decryption-failed.error';
import type { EgressRepository } from '@runners/domain/repositories/egress.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import { EgressTraffic } from '@runners/domain/value-objects/egress-traffic.vo';
import { EgressUrl } from '@runners/domain/value-objects/egress-url.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { ProvisionUrl } from '@runners/domain/value-objects/provision-url.vo';
import { RunnerLabels } from '@runners/domain/value-objects/runner-labels.vo';
import { RunnerWork } from '@runners/domain/value-objects/runner-work.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const CLAIM_BY = new Date(STARTED_AT.getTime() + 60_000);

const THROUGH_POOL = { kind: 'pool' as const, id: POOL_ID.value };

const THROUGH_TRUST = { kind: 'trust' as const, id: TRUST_ID.value };

const HOST = HOST_ID.value;

const IMAGE = 'ghcr.io/acme/runner:main';

const WORKSPACE = WorkspaceId.of('ws_1');

const idleSandbox = () =>
  aSandbox({
    workspaceId: WORKSPACE,
    hostId: HOST_ID,
    at: STARTED_AT,
  }).releaseRun(RunId.of('run_1'), STARTED_AT);

const PLATFORM: PlatformEgressSettings = {
  url: EgressUrl.of('https://egress.usespotlight.ai'),
  tokenHash: hashOf('7'),
};

const PROVISIONER: PlatformPoolSettings = {
  url: ProvisionUrl.of('https://provision.deployment.example.com/runs'),
  secret: secretOf('m'),
  labels: RunnerLabels.none(),
  egress: EgressReference.platform(),
  images: null,
  startsDisabled: false,
  allows: {},
};

const running = (
  pool: RunnerPool | null,
  input: {
    alive?: readonly Runner[];
    existing?: Runner | null;
    working?: readonly Runner[];
    answer?: ProvisionAnswer;
    unsaved?: Error;
    unadded?: Error;
    trust?: RunnerTrust | null;
    host?: RunnerHost | null;
    decryptionFails?: boolean;
    insecureAllowed?: boolean;
    egress?: Egress | null;
    platform?: PlatformEgressSettings | null;
    platformPool?: PlatformPoolSettings | null;
    sandboxes?: readonly Sandbox[];
    answeredAt?: Date;
  } = {},
) => {
  const known =
    input.host === undefined
      ? aHost({ sandboxes: ['sandbox_1', 'sandbox_2'] })
      : input.host;
  const { hosts } = known ? storedHosts(known) : storedHosts();
  const added: Runner[] = [];
  const logged: unknown[] = [];
  const saved: Runner[] = [];
  const called: ProvisionCall[] = [];
  const fullPools = new FullPools();
  const unreadyImages = new UnreadyImages();
  const informed: unknown[] = [];
  let issued = 0;
  const { sandboxes, placements } = storedSandboxes(
    {},
    ...(input.sandboxes ?? []),
  );
  const service = new Runners(
    partial<RunnerPoolRepository>({
      findForStart: vi.fn(async () => pool),
    }),
    partial<RunnerTrustRepository>({
      find: vi.fn(async () => input.trust ?? null),
    }),
    hosts,
    partial<RunnerRepository>({
      aliveIn: vi.fn(async () => input.alive ?? []),
      add: vi.fn(async (runner: Runner) => {
        if (input.unadded) {
          throw input.unadded;
        }
        added.push(runner);
      }),
      find: vi.fn(
        async (id: RunnerId) =>
          input.working?.find((each) => each.id.equals(id)) ??
          input.existing ??
          (added.length > 0 ? added[added.length - 1] : null),
      ),
      save: vi.fn(async (runner: Runner) => {
        if (input.unsaved) {
          throw input.unsaved;
        }
        saved.push(runner);
      }),
      findByWork: vi.fn(
        async () => input.working ?? (input.existing ? [input.existing] : []),
      ),
    }),
    sandboxes,
    placements,
    partial<EgressRepository>({
      find: vi.fn(async () => input.egress ?? null),
    }),
    partial<ProvisionCallsPort>({
      call: vi.fn(async (call: ProvisionCall) => {
        called.push(call);
        return Promise.resolve<ProvisionAnswer>(
          input.answer ?? { outcome: 'accepted' },
        );
      }),
    }),
    {
      encrypt: vi.fn(),
      decrypt: vi.fn(async () => {
        if (input.decryptionFails) {
          throw new ProvisionSecretDecryptionFailedError(POOL_ID.value);
        }
        return secretOf('s');
      }),
    } satisfies ProvisionSecretsPort,
    {
      insecureAllowed: input.insecureAllowed ?? false,
      platformEgress: input.platform ?? null,
      platformPool: input.platformPool ?? null,
    },
    {
      issue: () =>
        issued++ % 2 === 0
          ? { token: 'one-run-token', hash: 'c'.repeat(64) }
          : { token: 'egress-token', hash: 'e'.repeat(64) },
      hash: () => 'c'.repeat(64),
    },
    { generate: () => 'pooled_9' },
    partial<TransactionPort>({
      inTransaction: <T>(work: () => Promise<T>) => work(),
    }),
    partial<LoggerPort>({
      warn: () => undefined,
      info: (fields: unknown) => {
        informed.push(fields);
      },
      error: (fields: unknown) => {
        logged.push(fields);
      },
    }),
    fullPools,
    unreadyImages,
    { now: () => input.answeredAt ?? STARTED_AT, sleep: async () => {} },
  );

  return {
    service,
    added,
    saved,
    called,
    logged,
    informed,
    hosts,
    fullPools,
    unreadyImages,
  };
};

// The pool may be asked for no work with this image then.
const isHeld = (
  unready: UnreadyImages,
  poolId: string,
  image: RunnerImage | null,
  now: Date,
): boolean =>
  unready
    .roomsIn(poolId, now)
    .some((each) => each.left === 0 && each.image?.value === image?.value);

describe('Runners', () => {
  describe('starting a runner for a pull pool', () => {
    it('starts one, and returns its one-run token once', async () => {
      const { service, added } = running(aPullPool());

      await expect(
        service.start(THROUGH_POOL, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({
        outcome: 'started',
        runnerId: RunnerId.of('pooled_9'),
        token: 'one-run-token',
        egressToken: 'egress-token',
      });
      expect(added[0]?.offer.values).toEqual(['linux']);
      expect(added[0]?.running?.image.value).toBe(IMAGE);
      expect(added[0]?.running?.isDefault).toBe(true);
      expect(added[0]?.installed[0]?.version?.value).toBe('2.1.0');
      expect(added[0]?.source.equals(CredentialSource.ofId(POOL_ID))).toBe(
        true,
      );
      expect(added[0]?.hostId?.value).toBe(HOST);
      expect(added[0]?.tokenHash.value).toBe('c'.repeat(64));
      expect(added[0]?.egressTokenHash?.value).toBe('e'.repeat(64));
    });

    it('starts one that takes only work that requests the image it runs', async () => {
      const { service, added } = running(aPullPool());

      await service.start(
        THROUGH_POOL,
        HOST,
        'ghcr.io/acme/widgets:1',
        STARTED_AT,
        CLAIM_BY,
      );

      const offer = added.length > 0 ? added[0].offer : undefined;

      expect(offer?.supports(RunnerImage.of('ghcr.io/acme/widgets:1'))).toBe(
        true,
      );
      expect(offer?.supports(RunnerImage.of(IMAGE))).toBe(false);
      expect(offer?.supports(null)).toBe(false);
    });

    it('starts none for an image the host did not report serving', async () => {
      for (const image of ['ghcr.io/acme/elsewhere:1', 'ghcr.io/acme/old:1']) {
        const { service, added } = running(aPullPool());

        await expect(
          service.start(THROUGH_POOL, HOST, image, STARTED_AT, CLAIM_BY),
        ).resolves.toEqual({ outcome: 'image-unreported' });
        expect(added).toEqual([]);
      }
    });

    it('starts none past maxRuns', async () => {
      const { service, added } = running(aPullPool({ maxRuns: 1 }), {
        alive: [aRunner()],
      });

      await expect(
        service.start(THROUGH_POOL, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({ outcome: 'full' });
      expect(added).toEqual([]);
    });

    it('counts a live sandbox no run is in against maxRuns', async () => {
      const { service, added } = running(aPullPool({ maxRuns: 1 }), {
        sandboxes: [idleSandbox()],
      });

      await expect(
        service.start(THROUGH_POOL, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({ outcome: 'full' });
      expect(added).toEqual([]);
    });

    it('starts one into a ready sandbox of the host with no run in it, as that sandbox holds its slot', async () => {
      const { service, added } = running(aPullPool({ maxRuns: 1 }), {
        sandboxes: [idleSandbox()],
      });

      await expect(
        service.start(
          THROUGH_POOL,
          HOST,
          IMAGE,
          STARTED_AT,
          CLAIM_BY,
          'sandbox_1',
        ),
      ).resolves.toMatchObject({ outcome: 'started' });
      expect(added).toHaveLength(1);
    });

    it('starts none into an idle sandbox past maxRuns, counting the runners already alive in the pool', async () => {
      const { service, added } = running(aPullPool({ maxRuns: 1 }), {
        alive: [aRunner()],
        sandboxes: [idleSandbox()],
      });

      await expect(
        service.start(
          THROUGH_POOL,
          HOST,
          IMAGE,
          STARTED_AT,
          CLAIM_BY,
          'sandbox_1',
        ),
      ).resolves.toEqual({ outcome: 'full' });
      expect(added).toEqual([]);
    });

    it('starts one beside an idle sandbox and the runner that waits to enter it, as they take one slot', async () => {
      const { service, added } = running(aPullPool({ maxRuns: 2 }), {
        alive: [aRunner({ enters: 'sandbox_1' })],
        sandboxes: [idleSandbox()],
      });

      await expect(
        service.start(THROUGH_POOL, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toMatchObject({ outcome: 'started' });
      expect(added).toHaveLength(1);
      expect(added[0].enters).toBeNull();
    });

    it('records the sandbox a runner starts to enter', async () => {
      const { service, added } = running(aPullPool({ maxRuns: 1 }), {
        sandboxes: [idleSandbox()],
      });

      await service.start(
        THROUGH_POOL,
        HOST,
        IMAGE,
        STARTED_AT,
        CLAIM_BY,
        'sandbox_1',
      );

      expect(added[0].enters).toEqual(SandboxId.of('sandbox_1'));
    });

    it('lets another idle sandbox of the pool keep its slot when a runner enters one', async () => {
      const { service, added } = running(aPullPool({ maxRuns: 2 }), {
        sandboxes: [
          idleSandbox(),
          aSandbox({
            id: 'sandbox_2',
            workspaceId: WORKSPACE,
            key: 'task-task_2',
            hostId: HOST_ID,
            runId: 'run_2',
            at: STARTED_AT,
          }).releaseRun(RunId.of('run_2'), STARTED_AT),
        ],
        alive: [aRunner()],
      });

      await expect(
        service.start(
          THROUGH_POOL,
          HOST,
          IMAGE,
          STARTED_AT,
          CLAIM_BY,
          'sandbox_1',
        ),
      ).resolves.toEqual({ outcome: 'full' });
      expect(added).toEqual([]);
    });

    it('starts none into a sandbox that is busy, still starting or on another host', async () => {
      for (const { sandbox, host } of [
        {
          sandbox: aSandbox({
            workspaceId: WORKSPACE,
            hostId: HOST_ID,
            at: STARTED_AT,
          }),
        },
        {
          sandbox: aSandbox({
            workspaceId: WORKSPACE,
            hostId: HOST_ID,
            at: STARTED_AT,
          }).releaseRun(RunId.of('run_1'), STARTED_AT),
          host: aHost(),
        },
        {
          sandbox: aSandbox({
            workspaceId: WORKSPACE,
            hostId: HostId.of('Z7Q2M4ZC3VYH6N5RB8WX1TDJ9P'),
            at: STARTED_AT,
          }).releaseRun(RunId.of('run_1'), STARTED_AT),
        },
      ]) {
        const { service, added } = running(aPullPool(), {
          sandboxes: [sandbox],
          host,
        });

        await expect(
          service.start(
            THROUGH_POOL,
            HOST,
            IMAGE,
            STARTED_AT,
            CLAIM_BY,
            'sandbox_1',
          ),
        ).resolves.toEqual({ outcome: 'full' });
        expect(added).toEqual([]);
      }
    });

    it('starts none for a pool that is gone, or that provisions instead', async () => {
      await expect(
        running(null).service.start(
          THROUGH_POOL,
          HOST,
          IMAGE,
          STARTED_AT,
          CLAIM_BY,
        ),
      ).resolves.toEqual({ outcome: 'gone' });
      await expect(
        running(aPushPool()).service.start(
          THROUGH_POOL,
          HOST,
          IMAGE,
          STARTED_AT,
          CLAIM_BY,
        ),
      ).resolves.toEqual({ outcome: 'gone' });
    });
  });

  describe('starting a runner for a host', () => {
    it('starts none for a host that never reported', async () => {
      const { service, added } = running(aPullPool(), { host: null });

      await expect(
        service.start(THROUGH_POOL, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({ outcome: 'host-unreported' });
      expect(added).toEqual([]);
    });

    it('starts none for a host that reports through another pool or trust', async () => {
      const { service, added } = running(aPullPool(), {
        trust: aTrust(),
        host: aHost({ through: aTrust() }),
      });

      await expect(
        service.start(THROUGH_POOL, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({ outcome: 'host-unreported' });
      await expect(
        running(aPullPool()).service.start(
          THROUGH_TRUST,
          HOST,
          IMAGE,
          STARTED_AT,
          CLAIM_BY,
        ),
      ).resolves.toEqual({ outcome: 'host-unreported' });
      expect(added).toEqual([]);
    });

    it('starts none for a host on a release older than the host minimum, and says both releases', async () => {
      const { service, added } = running(aPullPool(), {
        host: aHost({ release: 'v0.0.9' }),
      });

      await expect(
        service.start(THROUGH_POOL, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({
        outcome: 'host-outdated',
        release: 'v0.0.9',
        minimum: MIN_HOST_RELEASE,
      });
      expect(added).toEqual([]);
    });

    it('starts one for a host on the host minimum', async () => {
      const { service } = running(aPullPool(), {
        host: aHost({ release: MIN_HOST_RELEASE }),
      });

      await expect(
        service.start(THROUGH_POOL, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toMatchObject({ outcome: 'started' });
    });
  });

  describe('saying whether a host reports through a pool or trust', () => {
    it('says so for a host that reported through that pool', async () => {
      await expect(
        running(aPullPool()).service.reports(THROUGH_POOL, HOST),
      ).resolves.toBe(true);
    });

    it('says not for a host that never reported, or through another pool or trust', async () => {
      await expect(
        running(aPullPool(), { host: null }).service.reports(
          THROUGH_POOL,
          HOST,
        ),
      ).resolves.toBe(false);
      await expect(
        running(aPullPool()).service.reports(THROUGH_TRUST, HOST),
      ).resolves.toBe(false);
    });

    it('says not for a name no host could have', async () => {
      await expect(
        running(aPullPool()).service.reports(THROUGH_POOL, 'x'),
      ).resolves.toBe(false);
    });
  });

  describe('saying whether a host is another pool’s or trust’s', () => {
    it('says so only for a host known through another one', async () => {
      const { service } = running(aPullPool());

      await expect(service.isAnothersHost(THROUGH_TRUST, HOST)).resolves.toBe(
        true,
      );
      await expect(service.isAnothersHost(THROUGH_POOL, HOST)).resolves.toBe(
        false,
      );
    });

    it('says not for a host that is not known, or a name no host could have', async () => {
      const { service } = running(aPullPool(), { host: null });

      await expect(service.isAnothersHost(THROUGH_POOL, HOST)).resolves.toBe(
        false,
      );
      await expect(service.isAnothersHost(THROUGH_POOL, 'x')).resolves.toBe(
        false,
      );
    });
  });

  describe('starting a runner through a trust', () => {
    it('starts one under the trust’s labels, and returns its one-run token once', async () => {
      const { service, added } = running(null, {
        trust: aTrust(),
        host: aHost({ through: aTrust() }),
      });

      await expect(
        service.start(THROUGH_TRUST, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({
        outcome: 'started',
        runnerId: RunnerId.of('pooled_9'),
        token: 'one-run-token',
        egressToken: 'egress-token',
      });
      expect(added[0]?.offer.values).toEqual(['vpc-internal']);
      expect(added[0]?.offer.running?.image.value).toBe(IMAGE);
      expect(added[0]?.source.equals(CredentialSource.ofId(TRUST_ID))).toBe(
        true,
      );
    });

    it('starts one however many are already alive, since a trust sets no maxRuns', async () => {
      const { service, added } = running(null, {
        trust: aTrust(),
        host: aHost({ through: aTrust() }),
        alive: [aRunner(), aRunner({ id: 'pooled_2' })],
      });

      await expect(
        service.start(THROUGH_TRUST, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toMatchObject({ outcome: 'started' });
      expect(added).toHaveLength(1);
    });

    it('starts none for a trust that is gone or deleted', async () => {
      await expect(
        running(null, {
          trust: null,
          host: aHost({ through: aTrust() }),
        }).service.start(THROUGH_TRUST, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({ outcome: 'gone' });
      await expect(
        running(null, {
          trust: aTrust().delete(changeActorIn()),
          host: aHost({ through: aTrust() }),
        }).service.start(THROUGH_TRUST, HOST, IMAGE, STARTED_AT, CLAIM_BY),
      ).resolves.toEqual({ outcome: 'gone' });
    });
  });

  describe('provisioning a runner for a push pool', () => {
    const request = {
      poolId: POOL_ID.value,
      runnerId: RunnerId.of('pooled_1'),
      work: { kind: 'run' as const, id: 'run_1' },
      tags: { taskId: 'task_1' },
      labels: ['sandbox'],
      image: 'ghcr.io/acme/widgets:1',
      usesSecrets: false,
      needsEgress: false,
      claimBy: CLAIM_BY,
    };

    it('fails as unusable, starting no runner and calling nobody, when a run that needs egress meets a pool that names none', async () => {
      const { service, added, saved, called } = running(aPushPool());

      await expect(
        service.provision({ ...request, needsEgress: true }, STARTED_AT),
      ).resolves.toMatchObject({ outcome: 'failed', kind: 'unusable' });
      expect(called).toEqual([]);
      expect(added).toEqual([]);
      expect(saved).toEqual([]);
    });

    it('reserves a runner and calls provision with its one-run token', async () => {
      const { service, added, called } = running(aPushPool());

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'provisioned',
      });
      expect(added[0]?.id.value).toBe('pooled_1');
      expect(added[0]?.hostId).toBeNull();
      expect(called[0]).toMatchObject({
        messageId: 'pooled_1',
        pool: 'sandboxes',
        work: { kind: 'run', runId: 'run_1' },
        image: 'ghcr.io/acme/widgets:1',
        token: 'one-run-token',
        claimBy: CLAIM_BY,
      });
      expect(added[0]?.running).toBeNull();
      expect(added[0]?.egressTokenHash).toBeNull();
      expect(added[0]?.proxyCredentialHash).toBeNull();
      expect(called[0]?.egress).toBeNull();
    });

    it('gives the runner a proxy credential for the egress its pool names, and sends it with the egress URL', async () => {
      const { service, added, called } = running(
        aPushPool({ egress: EgressReference.to(EGRESS_ID) }),
        { egress: anEgress() },
      );

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'provisioned',
      });
      expect(added[0]?.proxyCredentialHash?.equals(hashOf('e'))).toBe(true);
      expect(called[0]?.egress).toEqual({
        url: 'https://egress.example.com',
        credential: 'egress-token',
        traffic: 'all',
      });
      expect(called[0]?.token).toBe('one-run-token');
    });

    it('sends whether the pool sends all traffic or only bound traffic through its egress', async () => {
      const { service, called } = running(
        aPushPool({
          egress: EgressReference.to(EGRESS_ID),
          egressTraffic: EgressTraffic.of('bound'),
        }),
        { egress: anEgress() },
      );

      await service.provision(request, STARTED_AT);

      expect(called[0]?.egress?.traffic).toBe('bound');
    });

    it('sends the platform egress URL when the pool names spotlight', async () => {
      const { service, called } = running(
        aPushPool({ egress: EgressReference.platform() }),
        { platform: PLATFORM },
      );

      await service.provision(request, STARTED_AT);

      expect(called[0]?.egress).toEqual({
        url: 'https://egress.usespotlight.ai',
        credential: 'egress-token',
        traffic: 'all',
      });
    });

    it('fails as unusable, calling nobody and releasing the runner, when the egress the pool names is not there', async () => {
      for (const input of [
        { egress: null },
        { egress: anEgress({ workspaceId: WorkspaceId.of('ws_other') }) },
      ]) {
        const { service, saved, called } = running(
          aPushPool({ egress: EgressReference.to(EGRESS_ID) }),
          input,
        );

        await expect(
          service.provision(request, STARTED_AT),
        ).resolves.toMatchObject({ outcome: 'failed', kind: 'unusable' });
        expect(called).toEqual([]);
        expect(saved[0]?.isDiscarded).toBe(true);
      }

      const platformless = running(
        aPushPool({ egress: EgressReference.platform() }),
      );

      await expect(
        platformless.service.provision(request, STARTED_AT),
      ).resolves.toMatchObject({ outcome: 'failed', kind: 'unusable' });
      expect(platformless.called).toEqual([]);
    });

    it('never sends a proxy credential to an egress in the clear unless the deployment allows it', async () => {
      const pool = aPushPool({ egress: EgressReference.to(EGRESS_ID) });
      const egress = anEgress({ url: 'http://egress.example.com' });
      const blocked = running(pool, { egress });

      await expect(
        blocked.service.provision(request, STARTED_AT),
      ).resolves.toMatchObject({ outcome: 'failed', kind: 'not-allowed' });
      expect(blocked.called).toEqual([]);

      await expect(
        running(pool, { egress, insecureAllowed: true }).service.provision(
          request,
          STARTED_AT,
        ),
      ).resolves.toEqual({ outcome: 'provisioned' });
    });

    it('names the change stack when the runner is provisioned for a check', async () => {
      const { service, called } = running(aPushPool());

      await service.provision(
        {
          ...request,
          work: { kind: 'check', id: 'stack_1', runId: RunId.of('run_1') },
          tags: {},
        },
        STARTED_AT,
      );

      expect(called[0]).toMatchObject({
        work: { kind: 'check', stackId: 'stack_1', runId: 'run_1' },
        tags: {},
      });
    });

    it('names the push diff and no run when the runner is provisioned for a diff', async () => {
      const { service, called } = running(aPushPool());

      await service.provision(
        {
          ...request,
          work: { kind: 'diff', id: 'diff_1' },
          tags: {},
        },
        STARTED_AT,
      );

      expect(called[0]?.work).toEqual({ kind: 'diff', diffId: 'diff_1' });
    });

    it('names no change stack when the runner is provisioned for a run', async () => {
      const { service, called } = running(aPushPool());

      await service.provision(request, STARTED_AT);

      expect(called[0]?.work).toEqual({ kind: 'run', runId: 'run_1' });
    });

    it('releases the runner and says why when provision fails', async () => {
      const { service, saved } = running(aPushPool(), {
        answer: {
          outcome: 'http-error',
          detail: 'Provision URL answered 500.',
        },
      });

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'failed',
        kind: 'http-error',
        detail: 'Provision URL answered 500.',
      });
      expect(saved[0]?.isDiscarded).toBe(true);
    });

    it('releases the runner and passes on the reason when the pool declines the work', async () => {
      const { service, saved } = running(aPushPool(), {
        answer: { outcome: 'declined', detail: 'No free run-hours left.' },
      });

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'failed',
        kind: 'declined',
        detail: 'No free run-hours left.',
      });
      expect(saved[0]?.isDiscarded).toBe(true);
    });

    it('releases the runner and takes the pool as full when the pool says it is full', async () => {
      const { service, saved } = running(aPushPool(), {
        answer: { outcome: 'full', retryAfterMs: null },
      });

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'full',
      });
      expect(saved[0]?.isDiscarded).toBe(true);
    });

    it('leaves a pool that said it is full alone for as long as its Retry-After says', async () => {
      const after = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);
      const { service, fullPools } = running(aPushPool(), {
        answer: { outcome: 'full', retryAfterMs: 30_000 },
        answeredAt: after(8_000),
      });

      await service.provision(request, STARTED_AT);

      expect(fullPools.holds(request.poolId, after(37_999))).toBe(true);
      expect(fullPools.holds(request.poolId, after(38_000))).toBe(false);
    });

    it('counts from the first 429 again once the pool accepts work', async () => {
      const after = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);
      const full = (ms: number) => ({
        calledAt: after(ms),
        answeredAt: after(ms),
        retryAfterMs: null,
      });
      const { service, fullPools } = running(aPushPool(), {
        answeredAt: after(5_000),
      });
      fullPools.noteFull(request.poolId, full(0));

      await service.provision(request, after(5_000));
      fullPools.noteFull(request.poolId, full(6_000));

      expect(fullPools.holds(request.poolId, after(11_000))).toBe(false);
    });

    it('keeps the wait and the count of a full pool when a call to it fails', async () => {
      const after = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);
      const full = (ms: number) => ({
        calledAt: after(ms),
        answeredAt: after(ms),
        retryAfterMs: null,
      });
      const { service, called, fullPools } = running(aPushPool(), {
        answer: { outcome: 'http-error', detail: 'It answered 500.' },
        answeredAt: after(6_000),
      });

      const calledBefore = service.provision(request, STARTED_AT);
      fullPools.noteFull(request.poolId, full(1_000));
      await calledBefore;

      expect(fullPools.holds(request.poolId, after(5_999))).toBe(true);
      expect(fullPools.holds(request.poolId, after(6_000))).toBe(false);

      await service.provision(request, after(6_000));
      fullPools.noteFull(request.poolId, full(7_000));

      expect(called).toHaveLength(2);
      expect(fullPools.holds(request.poolId, after(16_999))).toBe(true);
    });

    it('does not call a pool that answered another call 429 since it was chosen, and keeps its wait', async () => {
      const after = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);
      const { service, called, added, fullPools } = running(aPushPool(), {
        answeredAt: after(5_000),
      });
      fullPools.noteFull(request.poolId, {
        calledAt: STARTED_AT,
        answeredAt: after(1_000),
        retryAfterMs: 120_000,
      });

      await expect(service.provision(request, after(5_000))).resolves.toEqual({
        outcome: 'full',
      });
      expect(called).toEqual([]);
      expect(added).toEqual([]);
      expect(fullPools.holds(request.poolId, after(120_999))).toBe(true);
    });

    describe('to a pool that is not ready for the image', () => {
      const after = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);
      const image = RunnerImage.of(IMAGE);
      const forImage = { ...request, image: IMAGE };
      const notReady = {
        outcome: 'not-ready',
        detail: 'The image is being prepared.',
        retryAfterMs: 15_000,
      } as const;

      it('releases the runner, holds that image from when the answer came, and logs the reason', async () => {
        const { service, saved, informed, fullPools, unreadyImages } = running(
          aPushPool(),
          { answer: notReady, answeredAt: after(8_000) },
        );

        await expect(service.provision(forImage, STARTED_AT)).resolves.toEqual({
          outcome: 'not-ready',
        });
        expect(saved[0]?.isDiscarded).toBe(true);
        expect(
          isHeld(unreadyImages, request.poolId, image, after(22_999)),
        ).toBe(true);
        expect(
          isHeld(unreadyImages, request.poolId, image, after(23_000)),
        ).toBe(false);
        expect(fullPools.holds(request.poolId, after(8_000))).toBe(false);
        expect(informed).toEqual([
          expect.objectContaining({
            pool: request.poolId,
            image: IMAGE,
            reason: 'The image is being prepared.',
          }),
        ]);
      });

      it('makes no call for the held image, and calls for another one', async () => {
        const { service, called, added, unreadyImages } = running(aPushPool());
        unreadyImages.noteNotReady(request.poolId, image, {
          calledAt: STARTED_AT,
          answeredAt: STARTED_AT,
          retryAfterMs: 15_000,
        });

        await expect(service.provision(forImage, STARTED_AT)).resolves.toEqual({
          outcome: 'not-ready',
        });
        expect(called).toEqual([]);
        expect(added).toEqual([]);

        await expect(
          service.provision({ ...request, image: null }, STARTED_AT),
        ).resolves.toEqual({ outcome: 'provisioned' });
      });

      it.each([
        { outcome: 'accepted' } as const,
        { outcome: 'http-error', detail: 'It answered 500.' } as const,
      ])(
        'calls once for work that comes together after the hold, and again after the pool answered $outcome',
        async (answer) => {
          const { service, called, unreadyImages } = running(aPushPool(), {
            answer,
            answeredAt: after(15_000),
          });
          unreadyImages.noteNotReady(request.poolId, image, {
            calledAt: STARTED_AT,
            answeredAt: STARTED_AT,
            retryAfterMs: 15_000,
          });

          const [, second] = await Promise.all([
            service.provision(forImage, after(15_000)),
            service.provision(forImage, after(15_000)),
          ]);

          expect(second).toEqual({ outcome: 'not-ready' });
          expect(called).toHaveLength(1);

          await service.provision(forImage, after(15_000));

          expect(called).toHaveLength(2);
        },
      );

      it('lets other work ask after the hold when the work before it failed on an error', async () => {
        const lost = new Error('the database is down');
        const { service, unreadyImages } = running(aPushPool(), {
          unadded: lost,
          answeredAt: after(15_000),
        });
        unreadyImages.noteNotReady(request.poolId, image, {
          calledAt: STARTED_AT,
          answeredAt: STARTED_AT,
          retryAfterMs: 15_000,
        });

        await expect(
          service.provision(forImage, after(15_000)),
        ).rejects.toThrow(lost);
        await expect(
          service.provision(forImage, after(15_000)),
        ).rejects.toThrow(lost);
      });

      it('forgets the image once the pool takes work with it', async () => {
        const { service, unreadyImages } = running(aPushPool(), {
          answeredAt: after(15_000),
        });
        unreadyImages.noteNotReady(request.poolId, image, {
          calledAt: STARTED_AT,
          answeredAt: STARTED_AT,
          retryAfterMs: 15_000,
        });

        await service.provision(forImage, after(15_000));

        expect(unreadyImages.roomsIn(request.poolId, after(15_000))).toEqual(
          [],
        );
      });
    });

    it('still says why provision failed when releasing the runner fails, and logs it', async () => {
      const lost = new Error('the database is down');
      const { service, logged } = running(aPushPool(), {
        answer: {
          outcome: 'http-error',
          detail: 'Provision URL answered 500.',
        },
        unsaved: lost,
      });

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'failed',
        kind: 'http-error',
        detail: 'Provision URL answered 500.',
      });
      expect(logged).toEqual([{ err: lost, runner: 'pooled_1' }]);
    });

    it('signs the call with the pool’s secret, decrypted only to provision', async () => {
      const { service, called } = running(aPushPool());

      await service.provision(request, STARTED_AT);

      expect(called[0]?.secret.equals(secretOf('s'))).toBe(true);
    });

    it('fails as unusable, calling nobody and releasing the runner, when the keys here cannot decrypt the pool’s secret', async () => {
      const { service, saved, called } = running(aPushPool(), {
        decryptionFails: true,
      });

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'failed',
        kind: 'unusable',
        detail:
          'Cannot decrypt the provision secret with the keys of this deployment.',
      });
      expect(called).toEqual([]);
      expect(saved[0]?.isDiscarded).toBe(true);
    });

    it('never sends a one-run token in the clear unless the deployment allows it', async () => {
      const clear = aPushPool({ url: 'http://provision.example.com/runs' });
      const blocked = running(clear);

      await expect(
        blocked.service.provision(request, STARTED_AT),
      ).resolves.toMatchObject({ outcome: 'failed', kind: 'not-allowed' });
      expect(blocked.called).toEqual([]);
      expect(blocked.saved[0]?.isDiscarded).toBe(true);

      const allowing = running(clear, { insecureAllowed: true });

      await expect(
        allowing.service.provision(request, STARTED_AT),
      ).resolves.toEqual({ outcome: 'provisioned' });
    });

    it('provisions nothing for a pool that is gone, or that is pulled from', async () => {
      for (const pool of [null, aPullPool()]) {
        const { service, added, called } = running(pool);

        await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
          outcome: 'gone',
        });
        expect(added).toEqual([]);
        expect(called).toEqual([]);
      }
    });

    it('calls the provisioner of the deployment for the platform pool, under the deployment’s allow-list', async () => {
      const { service, called } = running(
        aPlatformPool({ egress: EgressReference.platform() }),
        { platformPool: PROVISIONER, platform: PLATFORM },
      );

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'provisioned',
      });
      expect(called[0]).toMatchObject({
        owner: 'deployment',
        url: PROVISIONER.url,
        pool: 'spotlight',
        egress: { url: 'https://egress.usespotlight.ai', traffic: 'all' },
      });
      expect(called[0]?.secret.equals(PROVISIONER.secret)).toBe(true);
    });

    it('answers gone, calling nobody, for work the operator no longer allows the platform pool', async () => {
      const { service, called, added } = running(
        aPlatformPool({ egress: EgressReference.platform() }),
        { platformPool: PROVISIONER, platform: PLATFORM },
      );

      await expect(
        service.provision(
          { ...request, usesSecrets: true, needsEgress: true },
          STARTED_AT,
        ),
      ).resolves.toEqual({ outcome: 'gone' });
      // The sandbox gets the real value of a secret, which needs no egress.
      await expect(
        service.provision({ ...request, usesSecrets: true }, STARTED_AT),
      ).resolves.toEqual({ outcome: 'gone' });
      await expect(
        service.provision(
          { ...request, work: { kind: 'diff', id: 'diff_1' } },
          STARTED_AT,
        ),
      ).resolves.toEqual({ outcome: 'gone' });
      expect(called).toEqual([]);
      expect(added).toEqual([]);
    });

    it('calls a workspace pool’s provisioner under the workspace’s allow-list', async () => {
      const { service, called } = running(aPushPool());

      await service.provision(request, STARTED_AT);

      expect(called[0]?.owner).toBe('workspace');
    });

    it('provisions nothing through a disabled platform pool, or while the deployment sets no platform provisioner', async () => {
      for (const [pool, platformPool] of [
        [aPlatformPool({ disabled: true }), PROVISIONER],
        [aPlatformPool(), null],
      ] as const) {
        const { service, added, called } = running(pool, { platformPool });

        await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
          outcome: 'gone',
        });
        expect(added).toEqual([]);
        expect(called).toEqual([]);
      }
    });

    it('calls nobody when the pool is full', async () => {
      const { service, called } = running(aPushPool({ maxRuns: 1 }), {
        alive: [aRunner()],
      });

      await expect(service.provision(request, STARTED_AT)).resolves.toEqual({
        outcome: 'full',
      });
      expect(called).toEqual([]);
    });
  });

  it('ends the runner with a lease on work that ended', async () => {
    const existing = aRunner().claim(RunnerWork.run('run_1'), STARTED_AT);
    const { service, saved } = running(aPullPool(), { existing });

    await service.workEnded({ kind: 'run', id: 'run_1' }, STARTED_AT, null);

    expect(saved[0]?.hasEnded).toBe(true);
  });

  it('ends only the runner of the work whose lease ended, and every runner of it where none is named', async () => {
    const work = RunnerWork.of('diff', 'diff_1');
    const all = ['before', 'done', 'next'].map((id) =>
      aRunner({ id }).claim(work, STARTED_AT),
    );
    const at = new Date(STARTED_AT.getTime() + 3_000);
    const endedAtWord = async (by: string | null) => {
      const { service, saved } = running(aPullPool(), { working: all });

      await service.workEnded(
        { kind: 'diff', id: 'diff_1' },
        at,
        by === null ? null : RunnerId.of(by),
      );

      return saved.map((each) => each.id.value);
    };

    expect(await endedAtWord('done')).toEqual(['done']);
    expect(await endedAtWord('gone')).toEqual([]);
    expect(await endedAtWord(null)).toEqual(['before', 'done', 'next']);
  });

  it('records the work a runner claimed', async () => {
    const { service, saved } = running(aPullPool(), { existing: aRunner() });

    await service.claim(
      RunnerId.of('pooled_1'),
      { kind: 'check', id: 'stack_1' },
      STARTED_AT,
    );

    expect(saved[0]?.work?.equals(RunnerWork.check('stack_1'))).toBe(true);
  });

  it('records a push diff a runner claimed as a diff', async () => {
    const { service, saved } = running(aPullPool(), { existing: aRunner() });

    await service.claim(
      RunnerId.of('pooled_1'),
      { kind: 'diff', id: 'diff_1' },
      STARTED_AT,
    );

    expect(saved[0]?.work?.equals(RunnerWork.of('diff', 'diff_1'))).toBe(true);
  });

  it('says what work a runner leases, and nothing for a runner with none', async () => {
    const leasing = running(aPullPool(), {
      existing: aRunner().claim(RunnerWork.of('diff', 'diff_1'), STARTED_AT),
    });
    const idle = running(aPullPool(), { existing: aRunner() });

    await expect(
      leasing.service.leaseOf(RunnerId.of('pooled_1')),
    ).resolves.toEqual({ kind: 'diff', id: 'diff_1' });
    await expect(
      idle.service.leaseOf(RunnerId.of('pooled_1')),
    ).resolves.toBeNull();
  });

  it('says whether Spotlight refused the egress of a runner it provisioned', async () => {
    const behindEgress = aRunner({
      through: aPushPool({ egress: EgressReference.platform() }),
      host: null,
      proxyCredentialHash: hashOf('d'),
    });
    const refused = behindEgress.egressRefused(STARTED_AT);

    await expect(
      running(null, { existing: refused }).service.egressRefused(
        RunnerId.of('pooled_1'),
      ),
    ).resolves.toBe(true);
    await expect(
      running(null, { existing: behindEgress }).service.egressRefused(
        RunnerId.of('pooled_1'),
      ),
    ).resolves.toBe(false);
    await expect(
      running(null).service.egressRefused(RunnerId.of('pooled_1')),
    ).resolves.toBe(false);
  });
});
