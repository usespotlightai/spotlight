import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { RunnerConfiguration } from '@runners/application/services/runner-configuration.service';
import { anEgress } from '@runners/domain/aggregates/egress.fake-spec';
import {
  aPlatformPool,
  aPullPool,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import { WorkspaceRunners } from '@runners/domain/aggregates/workspace-runners.aggregate';
import type { EgressRepository } from '@runners/domain/repositories/egress.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { WorkspaceRunnersRepository } from '@runners/domain/repositories/workspace-runners.repository';
import { PoolKey } from '@runners/domain/value-objects/pool-key.vo';
import { RunnerLabels } from '@runners/domain/value-objects/runner-labels.vo';
import { RunnerTrustId } from '@runners/domain/value-objects/runner-trust-id.vo';
import { TrustKey } from '@runners/domain/value-objects/trust-key.vo';
import { TrustedWorkload } from '@runners/domain/value-objects/trusted-workload.vo';
import { WorkspaceRunnersId } from '@runners/domain/value-objects/workspace-runners-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TRUST = RunnerTrustId.of('trust_1');

const trust = RunnerTrust.rehydrate({
  id: TRUST,
  workspaceId: WORKSPACE,
  key: TrustKey.of('production'),
  workload: TrustedWorkload.of({
    issuer: 'https://oidc.example.com',
    subject: 'runner',
    audience: 'spotlight',
  }),
  labels: RunnerLabels.of(['gpu']),
  version: 0,
});

const declared = WorkspaceRunners.rehydrate({
  id: WorkspaceRunnersId.of('declared_1'),
  workspaceId: WORKSPACE,
  trusts: [TrustKey.of('production')],
  pools: [PoolKey.of('ephemeral')],
  workingCopies: WorkingCopyStoreName.of('pando-eu'),
  version: 0,
});

const pool = aPullPool({ maxRuns: 4, tokenVersion: 2 });

const egress = anEgress();

const configuration = new RunnerConfiguration(
  partial<RunnerTrustRepository>({
    inWorkspace: async () => [trust],
    find: async () => trust,
  }),
  partial<WorkspaceRunnersRepository>({
    ofWorkspace: async () => declared,
    find: async () => declared,
  }),
  partial<WorkspaceReaderPort>({ slugOf: async () => 'acme' }),
  partial<RunnerPoolRepository>({
    inWorkspace: async () => [pool, aPlatformPool()],
    ownedIn: async () => [pool],
    find: async () => aPlatformPool(),
    findOwned: async () => pool,
  }),
  partial<EgressRepository>({
    inWorkspace: async () => [egress],
    find: async () => egress,
  }),
);

describe('RunnerConfiguration', () => {
  it('configures the trusts, the pools, the egresses and the declaration', async () => {
    await expect(configuration.in(WORKSPACE)).resolves.toEqual({
      trusts: [
        {
          id: 'trust_1',
          address: 'production',
          workspaceId: WORKSPACE,
          key: 'production',
          issuer: 'https://oidc.example.com',
          subject: 'runner',
          audience: 'spotlight',
          labels: ['gpu'],
          workingCopies: null,
        },
      ],
      pools: [
        {
          id: 'pool_1',
          address: 'ephemeral',
          workspaceId: pool.workspaceId,
          key: 'ephemeral',
          labels: ['linux'],
          maxRuns: 4,
          tokenVersion: 2,
          provision: null,
          workingCopies: null,
        },
      ],
      egresses: [
        {
          id: 'egress_1',
          address: 'shared',
          workspaceId: egress.workspaceId,
          key: 'shared',
          url: 'https://egress.example.com',
          tokenVersion: 1,
        },
      ],
      declared: {
        id: 'declared_1',
        address: 'acme',
        workspaceId: WORKSPACE,
        trusts: ['production'],
        pools: ['ephemeral'],
        workingCopies: { store: 'pando-eu' },
      },
    });
  });

  it('leaves out the platform pool, which Terraform does not change', async () => {
    const configured = await configuration.in(WORKSPACE);

    expect(configured.pools.map((each) => each.key)).toEqual(['ephemeral']);
    await expect(configuration.poolWithId('pool_1')).resolves.toMatchObject({
      key: 'ephemeral',
    });
  });

  it('configures each trust, pool, egress and declaration by its id', async () => {
    await expect(configuration.trustWithId('trust_1')).resolves.toMatchObject({
      key: 'production',
    });
    await expect(configuration.poolWithId('pool_1')).resolves.toMatchObject({
      key: 'ephemeral',
    });
    await expect(configuration.egressWithId('egress_1')).resolves.toMatchObject(
      { key: 'shared' },
    );
    await expect(
      configuration.workspaceRunnersWithId('declared_1'),
    ).resolves.toMatchObject({ address: 'acme', trusts: ['production'] });
  });
});
