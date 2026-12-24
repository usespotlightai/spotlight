import { scopeRecorder } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { RunnerAuthenticator } from '@runners/application/services/runner-authenticator.service';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import {
  aPullPool,
  aPushPool,
  aTrust,
  hashOf,
  POOL_ID,
  TRUST_ID,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { ExpectedWorkload } from '@shared-kernel/application/ports/workload-tokens.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type { WorkloadClaims } from '@shared-kernel/domain/value-objects/workload-claims.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const POOL_TOKEN = 'pool-token';

const WORKLOAD_TOKEN = 'workload-token';

const CLAIMS: WorkloadClaims = {
  issuer: 'https://oidc.example.com/cluster',
  subject: 'system:serviceaccount:spotlight:runner',
  audiences: ['spotlight'],
  customClaims: {},
};

const authenticating = (
  input: {
    pool?: RunnerPool | null;
    trust?: RunnerTrust | null;
    claims?: WorkloadClaims | null;
    open?: boolean;
  } = {},
) => {
  const findByTokenHash = vi.fn(async (hash: TokenHash) =>
    hash.equals(hashOf('a'))
      ? input.pool === undefined
        ? aPullPool()
        : input.pool
      : null,
  );
  const recorder = scopeRecorder();
  const verifiedIn: (string | null)[] = [];
  const verify = vi.fn(async (token: string, _expected: ExpectedWorkload) => {
    verifiedIn.push(recorder.current());

    return token === WORKLOAD_TOKEN
      ? input.claims === undefined
        ? CLAIMS
        : input.claims
      : null;
  });
  const isOpen = vi.fn(async () => input.open ?? true);

  const authenticator = new RunnerAuthenticator(
    partial<RunnerPoolRepository>({ findByTokenHash }),
    partial<RunnerTrustRepository>({
      find: vi.fn(async () =>
        input.trust === undefined ? aTrust() : input.trust,
      ),
    }),
    { verify },
    partial<WorkspaceReaderPort>({ isOpen }),
    {
      issue: () => ({ token: 'unused', hash: 'unused' }),
      hash: (token: string) =>
        token === POOL_TOKEN ? 'a'.repeat(64) : 'f'.repeat(64),
    },
    recorder.scope,
  );

  return { authenticator, findByTokenHash, verify, verifiedIn, isOpen };
};

const pooled = { bearer: POOL_TOKEN, trust: undefined };

const trusted = { bearer: WORKLOAD_TOKEN, trust: TRUST_ID.value };

describe('RunnerAuthenticator', () => {
  describe('through a pool', () => {
    it('authenticates a host with the token a pull pool pulls with, to the pool’s workspace', async () => {
      await expect(
        authenticating().authenticator.authenticate(pooled),
      ).resolves.toEqual({
        source: expect.objectContaining({
          kind: 'pool',
          id: POOL_ID.value,
        }) as unknown,
        workspaceId: WorkspaceId.of('ws_1'),
        offer: RunnerOffer.of(['linux']),
        workingCopies: null,
      });
    });

    it('authenticates no host with a token no pool pulls with', async () => {
      await expect(
        authenticating().authenticator.authenticate({
          bearer: 'stolen',
          trust: undefined,
        }),
      ).resolves.toBeNull();
    });

    it('authenticates no host to a pool that provisions its runners instead', async () => {
      await expect(
        authenticating({ pool: aPushPool() }).authenticator.authenticate(
          pooled,
        ),
      ).resolves.toBeNull();
    });

    it('authenticates no host to a pool that is deleted', async () => {
      await expect(
        authenticating({
          pool: aPullPool().delete(changeActorIn()),
        }).authenticator.authenticate(pooled),
      ).resolves.toBeNull();
    });
  });

  describe('through a trust', () => {
    it('verifies the workload within the outbound scope of the trust’s workspace', async () => {
      const { authenticator, verifiedIn } = authenticating();

      await authenticator.authenticate(trusted);

      expect(verifiedIn).toEqual(['ws_1']);
    });

    it('authenticates a workload whose token the trust’s issuer signed for it', async () => {
      const { authenticator, verify } = authenticating();

      await expect(authenticator.authenticate(trusted)).resolves.toEqual({
        source: expect.objectContaining({
          kind: 'trust',
          id: TRUST_ID.value,
        }) as unknown,
        workspaceId: WorkspaceId.of('ws_1'),
        offer: RunnerOffer.of(['vpc-internal']),
        workingCopies: null,
      });
      expect(verify).toHaveBeenCalledWith(WORKLOAD_TOKEN, {
        issuer: 'https://oidc.example.com/cluster',
        audience: 'spotlight',
      });
    });

    it('never looks the workload token up as a pool’s', async () => {
      const { authenticator, findByTokenHash } = authenticating();

      await authenticator.authenticate(trusted);

      expect(findByTokenHash).not.toHaveBeenCalled();
    });

    it('authenticates no workload the trust does not name', async () => {
      await expect(
        authenticating({
          claims: { ...CLAIMS, subject: 'system:serviceaccount:other:pod' },
        }).authenticator.authenticate(trusted),
      ).resolves.toBeNull();
    });

    it('authenticates no token that does not verify', async () => {
      await expect(
        authenticating({ claims: null }).authenticator.authenticate(trusted),
      ).resolves.toBeNull();
    });

    it('authenticates nothing through a trust that is unknown or deleted', async () => {
      await expect(
        authenticating({ trust: null }).authenticator.authenticate(trusted),
      ).resolves.toBeNull();
      await expect(
        authenticating({
          trust: aTrust().delete(changeActorIn()),
        }).authenticator.authenticate(trusted),
      ).resolves.toBeNull();
    });
  });

  it('authenticates nobody without a bearer token', async () => {
    const { authenticator, findByTokenHash, verify } = authenticating();

    await expect(
      authenticator.authenticate({ bearer: undefined, trust: TRUST_ID.value }),
    ).resolves.toBeNull();
    await expect(
      authenticator.authenticate({ bearer: '', trust: undefined }),
    ).resolves.toBeNull();
    expect(findByTokenHash).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
  });

  it('authenticates nobody to a workspace that is deleted, and verifies no token for it', async () => {
    const { authenticator, isOpen, verify } = authenticating({ open: false });

    await expect(authenticator.authenticate(pooled)).resolves.toBeNull();
    await expect(authenticator.authenticate(trusted)).resolves.toBeNull();
    expect(isOpen).toHaveBeenCalledWith(WorkspaceId.of('ws_1'));
    expect(verify).not.toHaveBeenCalled();
  });
});
