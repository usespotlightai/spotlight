import { WorkingCopyStores } from '@runners/application/services/working-copy-stores.service';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { WorkspaceRunners } from '@runners/domain/aggregates/workspace-runners.aggregate';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import type { WorkspaceRunnersRepository } from '@runners/domain/repositories/workspace-runners.repository';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { RunnerTrustId } from '@runners/domain/value-objects/runner-trust-id.vo';
import { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';
import { WorkspaceRunnersId } from '@runners/domain/value-objects/workspace-runners-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const STORE = WorkingCopyStore.of({ store: 's3://team-a', base: 'base-v1' });

const stores = (input: {
  runner?: CredentialSource;
  sandbox?: CredentialSource | null;
  pool?: Partial<RunnerPool>;
  trust?: Partial<RunnerTrust>;
  declared?: WorkspaceRunners;
  owned?: readonly Partial<RunnerPool>[];
  trusted?: readonly Partial<RunnerTrust>[];
}) =>
  new WorkingCopyStores(
    partial<RunnerRepository>({
      find: async () =>
        input.runner ? partial<Runner>({ source: input.runner }) : null,
    }),
    partial<SandboxRepository>({
      find: async () =>
        input.sandbox === undefined
          ? null
          : partial<Sandbox>({ source: input.sandbox }),
    }),
    partial<RunnerPoolRepository>({
      ownedIn: async () =>
        (input.owned ?? []).map((each) =>
          partial<RunnerPool>({ isDeleted: false, ...each }),
        ),
      find: async () =>
        input.pool
          ? partial<RunnerPool>({ isDeleted: false, ...input.pool })
          : null,
    }),
    partial<RunnerTrustRepository>({
      inWorkspace: async () =>
        (input.trusted ?? []).map((each) =>
          partial<RunnerTrust>({ isDeleted: false, ...each }),
        ),
      find: async () =>
        input.trust
          ? partial<RunnerTrust>({ isDeleted: false, ...input.trust })
          : null,
    }),
    partial<WorkspaceRunnersRepository>({
      ofWorkspace: async () => input.declared ?? null,
    }),
  );

const pool = CredentialSource.ofId(PoolId.of('pool_1'));
const trust = CredentialSource.ofId(RunnerTrustId.of('trust_1'));

describe('WorkingCopyStores', () => {
  it('reads the store of a runner from its pool, never from the runner', async () => {
    await expect(
      stores({ runner: pool, pool: { workingCopies: STORE } }).ofRunner(
        RunnerId.of('runner_1'),
      ),
    ).resolves.toEqual({
      store: 's3://team-a',
      base: 'base-v1',
      formerBase: null,
    });
  });

  it('reads the store of a sandbox from the trust of its host', async () => {
    await expect(
      stores({ sandbox: trust, trust: { workingCopies: STORE } }).ofSandbox(
        SandboxId.of('sandbox_1'),
      ),
    ).resolves.toEqual({
      store: 's3://team-a',
      base: 'base-v1',
      formerBase: null,
    });
  });

  it('names no store for a pool that keeps none, a deleted one, or a runner or sandbox it does not know', async () => {
    await expect(
      stores({ runner: pool, pool: { workingCopies: null } }).ofRunner(
        RunnerId.of('runner_1'),
      ),
    ).resolves.toBeNull();
    await expect(
      stores({
        runner: pool,
        pool: { workingCopies: STORE, isDeleted: true },
      }).ofRunner(RunnerId.of('runner_1')),
    ).resolves.toBeNull();
    await expect(
      stores({}).ofRunner(RunnerId.of('runner_1')),
    ).resolves.toBeNull();
    await expect(
      stores({ sandbox: null }).ofSandbox(SandboxId.of('sandbox_1')),
    ).resolves.toBeNull();
  });

  it('keeps the working copies of work on no line in the store the workspace names, and in Spotlight’s archives when it names none or declares nothing', async () => {
    const declaring = (store: string | null) =>
      WorkspaceRunners.rehydrate({
        id: WorkspaceRunnersId.of('declared_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        trusts: [],
        pools: [],
        workingCopies: store === null ? null : WorkingCopyStoreName.of(store),
        version: 0,
      });
    const forWork = async (declared?: WorkspaceRunners) =>
      (
        await stores({ declared }).ofWorkspace(WorkspaceId.of('ws_1'))
      ).toParts();

    expect(await forWork(declaring('pando-eu'))).toEqual({
      kind: 'store',
      store: 'pando-eu',
    });
    expect(await forWork(declaring(null))).toEqual({ kind: 'spotlight' });
    expect(await forWork()).toEqual({ kind: 'spotlight' });
  });

  it('names each store that a pool the workspace owns or a trust of the workspace keeps, once', async () => {
    const keeping = (store: string | null) => ({
      keeps: store === null ? null : WorkingCopyStoreName.of(store),
    });
    const kept = await stores({
      owned: [keeping('pando-eu'), keeping(null)],
      trusted: [keeping('pando-eu'), keeping('pando-us')],
    }).keptIn(WorkspaceId.of('ws_1'));

    expect(kept.map((each) => each.value)).toEqual(['pando-eu', 'pando-us']);
  });
});
