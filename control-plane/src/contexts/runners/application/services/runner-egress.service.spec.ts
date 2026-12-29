import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { PlatformEgressSettings } from '@runners/application/ports/platform-egress-settings.port';
import { RunnerEgress } from '@runners/application/services/runner-egress.service';
import type { Egress } from '@runners/domain/aggregates/egress.aggregate';
import {
  anEgress,
  EGRESS_ID,
} from '@runners/domain/aggregates/egress.fake-spec';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aPlatformPool,
  aPushPool,
  aRunner,
  hashOf,
  STARTED_AT,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { EgressRepository } from '@runners/domain/repositories/egress.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import { EgressUrl } from '@runners/domain/value-objects/egress-url.vo';
import { RunnerWork } from '@runners/domain/value-objects/runner-work.vo';
import type { TokenIssuer } from '@shared-kernel/application/ports/token-issuer.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const later = (ms: number): Date => new Date(STARTED_AT.getTime() + ms);

const HASHES: Readonly<Record<string, string>> = {
  'egress-token': 'e',
  'platform-token': '7',
  'shared-token': '9',
  'proxy-credential': 'd',
};

const PLATFORM: PlatformEgressSettings = {
  url: EgressUrl.of('https://egress.usespotlight.ai'),
  tokenHash: hashOf('7'),
};

const egressOf = (
  stored: Runner | null,
  input: {
    pool?: RunnerPool | null;
    egress?: Egress | null;
    platform?: PlatformEgressSettings | null;
    platformPoolSet?: boolean;
    open?: boolean;
    saved?: Runner[];
  } = {},
) =>
  new RunnerEgress(
    partial<RunnerRepository>({
      findByEgressTokenHash: async (hash: TokenHash) =>
        stored?.egressTokenHash?.equals(hash) ? stored : null,
      findByProxyCredentialHash: async (hash: TokenHash) =>
        stored?.proxyCredentialHash?.equals(hash) ? stored : null,
      find: async (id: RunnerId) => (stored?.id.equals(id) ? stored : null),
      save: async (runner: Runner) => {
        input.saved?.push(runner);
      },
    }),
    partial<TokenIssuer>({
      hash: (token: string) => (HASHES[token] ?? 'f').repeat(64),
    }),
    partial<EgressRepository>({
      find: async () => input.egress ?? null,
      findByTokenHash: async (hash: TokenHash) =>
        input.egress?.tokenHash.equals(hash) ? input.egress : null,
    }),
    partial<RunnerPoolRepository>({
      find: async () => input.pool ?? null,
    }),
    partial<WorkspaceReaderPort>({
      isOpen: async () => input.open ?? true,
    }),
    input.platform === undefined ? PLATFORM : input.platform,
    { platformPoolSet: input.platformPoolSet ?? true },
  );

const throughShared = () =>
  aPushPool({ egress: EgressReference.to(EGRESS_ID) });

const proxied = (pool: RunnerPool) =>
  aRunner({ through: pool, host: null, proxyCredentialHash: hashOf('d') });

describe('RunnerEgress', () => {
  it('authenticates the egress of a runner with a lease on its work, for that work', async () => {
    const runner = aRunner().claim(RunnerWork.run('run_1'), later(1));

    await expect(
      egressOf(runner).authenticate('egress-token', later(2)),
    ).resolves.toEqual({
      runnerId: runner.id.value,
      workspaceId: runner.workspaceId.value,
      work: { kind: 'run', id: 'run_1' },
    });
  });

  it('does not accept a missing or unknown token, or a runner that leases nothing or has ended', async () => {
    const waiting = aRunner();
    const ended = waiting
      .claim(RunnerWork.check('stack_1'), later(1))
      .ended(later(2));

    await expect(
      egressOf(waiting).authenticate(undefined, later(1)),
    ).resolves.toBeNull();
    await expect(
      egressOf(waiting).authenticate('other', later(1)),
    ).resolves.toBeNull();
    await expect(
      egressOf(waiting).authenticate('egress-token', later(1)),
    ).resolves.toBeNull();
    await expect(
      egressOf(ended).authenticate('egress-token', later(3)),
    ).resolves.toBeNull();
  });

  it('keeps the egress token apart from the runner’s own', () => {
    const runner = aRunner();

    expect(runner.egressTokenHash?.equals(runner.tokenHash)).toBe(false);
    expect(runner.egressTokenHash?.equals(hashOf('e'))).toBe(true);
  });

  describe('keeping a refused egress with the runner of its proxy credential', () => {
    it('keeps the refusal with a runner that waits for its work', async () => {
      const saved: Runner[] = [];

      await egressOf(proxied(throughShared()), { saved }).refused(
        'proxy-credential',
        later(1),
      );

      expect(saved.map((each) => each.egressRefusedAt)).toEqual([later(1)]);
    });

    it('keeps nothing for an unknown proxy credential, or a runner that already claimed its work', async () => {
      const saved: Runner[] = [];
      const working = proxied(throughShared()).claim(
        RunnerWork.run('run_1'),
        later(1),
      );

      await egressOf(proxied(throughShared()), { saved }).refused(
        'other',
        later(1),
      );
      await egressOf(proxied(throughShared()), { saved }).refused('', later(1));
      await egressOf(working, { saved }).refused('proxy-credential', later(2));

      expect(saved).toEqual([]);
    });
  });

  describe('knowing a shared egress by its token', () => {
    it('knows the platform egress by the deployment’s token', async () => {
      await expect(
        egressOf(null).sharedWith('platform-token'),
      ).resolves.toEqual({ egressId: 'spotlight' });
    });

    it('knows an egress of a workspace that is not deleted by its token', async () => {
      await expect(
        egressOf(null, { egress: anEgress() }).sharedWith('shared-token'),
      ).resolves.toEqual({ egressId: EGRESS_ID.value });
    });

    it('knows no egress without a token, by an unknown one, without a platform egress, or in a deleted workspace', async () => {
      await expect(egressOf(null).sharedWith(undefined)).resolves.toBeNull();
      await expect(egressOf(null).sharedWith('other')).resolves.toBeNull();
      await expect(
        egressOf(null, { platform: null }).sharedWith('platform-token'),
      ).resolves.toBeNull();
      await expect(
        egressOf(null, { egress: anEgress(), open: false }).sharedWith(
          'shared-token',
        ),
      ).resolves.toBeNull();
      await expect(
        egressOf(null, {
          egress: anEgress().delete([], changeActorIn()),
        }).sharedWith('shared-token'),
      ).resolves.toBeNull();
    });
  });

  describe('authorizing a runner through a shared egress', () => {
    it('authorizes an alive runner whose pool names the egress, before it claims and with its work after', async () => {
      const pool = throughShared();
      const waiting = proxied(pool);
      const egress = { egressId: EGRESS_ID.value };

      await expect(
        egressOf(waiting, { pool, egress: anEgress() }).authorizeRunner(
          egress,
          'proxy-credential',
          later(1),
        ),
      ).resolves.toEqual({
        egressId: EGRESS_ID.value,
        runnerId: waiting.id.value,
        workspaceId: waiting.workspaceId.value,
        work: null,
      });

      const working = waiting.claim(RunnerWork.run('run_1'), later(1));

      await expect(
        egressOf(working, { pool, egress: anEgress() }).authorizeRunner(
          egress,
          'proxy-credential',
          later(2),
        ),
      ).resolves.toMatchObject({ work: { kind: 'run', id: 'run_1' } });
    });

    it('authorizes a runner through the platform egress when its pool names spotlight', async () => {
      const pool = aPushPool({ egress: EgressReference.platform() });

      await expect(
        egressOf(proxied(pool), { pool }).authorizeRunner(
          { egressId: 'spotlight' },
          'proxy-credential',
          later(1),
        ),
      ).resolves.toMatchObject({ egressId: 'spotlight', work: null });
    });

    it('authorizes a runner of the platform pool only while the deployment sets the platform provisioner, so that it gets no secret after, and still takes its connection records', async () => {
      const spotlight = { egressId: 'spotlight' };
      const egress = EgressReference.platform();

      for (const pool of [
        aPlatformPool({ egress, allows: { allowsSecrets: true } }),
        aPlatformPool({ egress, maxRuns: 5 }),
      ]) {
        const runner = proxied(pool).claim(RunnerWork.run('run_1'), later(1));
        const set = egressOf(runner, { pool });
        const unset = egressOf(runner, { pool, platformPoolSet: false });

        await expect(
          set.authorizeRunner(spotlight, 'proxy-credential', later(2)),
        ).resolves.toMatchObject({ work: { kind: 'run', id: 'run_1' } });
        await expect(
          unset.authorizeRunner(spotlight, 'proxy-credential', later(2)),
        ).resolves.toBeNull();
        await expect(
          unset.runnerForConnectionRecords(
            spotlight,
            'proxy-credential',
            later(2),
          ),
        ).resolves.toMatchObject({ work: { kind: 'run', id: 'run_1' } });
      }
    });

    it('authorizes a runner of a push pool of the workspace also while the deployment sets no platform provisioner', async () => {
      const pool = aPushPool({ egress: EgressReference.platform() });

      await expect(
        egressOf(proxied(pool), {
          pool,
          platformPoolSet: false,
        }).authorizeRunner(
          { egressId: 'spotlight' },
          'proxy-credential',
          later(1),
        ),
      ).resolves.toMatchObject({ egressId: 'spotlight' });
    });

    it('does not accept an unknown credential, a runner that is no longer alive, or a pool that names another egress', async () => {
      const pool = throughShared();
      const runner = proxied(pool);
      const egress = { egressId: EGRESS_ID.value };
      const setting = { pool, egress: anEgress() };

      await expect(
        egressOf(runner, setting).authorizeRunner(egress, 'other', later(1)),
      ).resolves.toBeNull();
      await expect(
        egressOf(runner, setting).authorizeRunner(egress, '', later(1)),
      ).resolves.toBeNull();
      await expect(
        egressOf(runner.ended(later(1)), setting).authorizeRunner(
          egress,
          'proxy-credential',
          later(2),
        ),
      ).resolves.toBeNull();
      await expect(
        egressOf(runner, setting).authorizeRunner(
          { egressId: 'spotlight' },
          'proxy-credential',
          later(1),
        ),
      ).resolves.toBeNull();
      await expect(
        egressOf(runner, setting).authorizeRunner(
          { egressId: 'egress_2' },
          'proxy-credential',
          later(1),
        ),
      ).resolves.toBeNull();
    });

    it('lets the egress record for a runner’s work for two minutes after the runner ended, but authorizes it no more', async () => {
      const pool = throughShared();
      const ended = proxied(pool)
        .claim(RunnerWork.run('run_1'), later(1))
        .ended(later(2));
      const egress = { egressId: EGRESS_ID.value };
      const setting = { pool, egress: anEgress() };

      await expect(
        egressOf(ended, setting).runnerForConnectionRecords(
          egress,
          'proxy-credential',
          later(2 + 120_000),
        ),
      ).resolves.toEqual({
        egressId: EGRESS_ID.value,
        runnerId: ended.id.value,
        workspaceId: ended.workspaceId.value,
        work: { kind: 'run', id: 'run_1' },
      });
      await expect(
        egressOf(ended, setting).runnerForConnectionRecords(
          egress,
          'proxy-credential',
          later(2 + 120_001),
        ),
      ).resolves.toBeNull();
      await expect(
        egressOf(ended, setting).runnerForConnectionRecords(
          { egressId: 'egress_2' },
          'proxy-credential',
          later(3),
        ),
      ).resolves.toBeNull();
      await expect(
        egressOf(ended, setting).authorizeRunner(
          egress,
          'proxy-credential',
          later(3),
        ),
      ).resolves.toBeNull();
    });

    it('does not accept a runner whose pool is gone, or an egress of another workspace', async () => {
      const pool = throughShared();
      const runner = proxied(pool);
      const egress = { egressId: EGRESS_ID.value };

      await expect(
        egressOf(runner, { pool: null, egress: anEgress() }).authorizeRunner(
          egress,
          'proxy-credential',
          later(1),
        ),
      ).resolves.toBeNull();
      await expect(
        egressOf(runner, {
          pool,
          egress: anEgress({ workspaceId: WorkspaceId.of('ws_other') }),
        }).authorizeRunner(egress, 'proxy-credential', later(1)),
      ).resolves.toBeNull();
    });

    it('accepts a runner through the platform egress only with a pool of its own workspace', async () => {
      const platformPoolOf = (workspaceId?: WorkspaceId) =>
        aPlatformPool({ egress: EgressReference.platform(), workspaceId });
      const runner = proxied(platformPoolOf()).claim(
        RunnerWork.run('run_1'),
        later(1),
      );
      const answersWith = (pool: RunnerPool) => {
        const egress = egressOf(runner, { pool });
        const asked = [
          { egressId: 'spotlight' },
          'proxy-credential',
          later(2),
        ] as const;

        return Promise.all([
          egress.authorizeRunner(...asked),
          egress.runnerForConnectionRecords(...asked),
        ]);
      };
      const accepted: unknown = expect.objectContaining({
        runnerId: runner.id.value,
      });

      await expect(answersWith(platformPoolOf())).resolves.toEqual([
        accepted,
        accepted,
      ]);
      await expect(
        answersWith(platformPoolOf(WorkspaceId.of('ws_other'))),
      ).resolves.toEqual([null, null]);
    });
  });
});
