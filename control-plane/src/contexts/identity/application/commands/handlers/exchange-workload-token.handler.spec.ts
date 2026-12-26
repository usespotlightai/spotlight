import { ExchangeWorkloadTokenCommand } from '@identity/application/commands/exchange-workload-token.command';
import { ExchangeWorkloadTokenHandler } from '@identity/application/commands/handlers/exchange-workload-token.handler';
import { scopeRecorder } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import { OidcTrust } from '@identity/domain/aggregates/oidc-trust.aggregate';
import { NoSuchWorkspaceError } from '@identity/domain/exceptions/no-such-workspace.error';
import type { OidcTrustRepository } from '@identity/domain/repositories/oidc-trust.repository';
import type { WorkspaceTokenRepository } from '@identity/domain/repositories/workspace-token.repository';
import { OidcTrustDescription } from '@identity/domain/value-objects/oidc-trust-description.vo';
import { OidcTrustId } from '@identity/domain/value-objects/oidc-trust-id.vo';
import { OidcTrustKey } from '@identity/domain/value-objects/oidc-trust-key.vo';
import { TokenLifetime } from '@identity/domain/value-objects/token-lifetime.vo';
import { TokenScopes } from '@identity/domain/value-objects/token-scopes.vo';
import { WorkloadRule } from '@identity/domain/value-objects/workload-rule.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TokenIssuer } from '@shared-kernel/application/ports/token-issuer.port';
import type { WorkloadTokensPort } from '@shared-kernel/application/ports/workload-tokens.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkloadClaims } from '@shared-kernel/domain/value-objects/workload-claims.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const ISSUER = 'https://token.actions.githubusercontent.com';
const MAIN = 'repo:acme/platform:ref:refs/heads/main';
const NOW = new Date('2026-09-25T10:00:00.000Z');

const SPEC = {
  id: OidcTrustId.of('trust_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  key: OidcTrustKey.of('github-main'),
  workload: WorkloadRule.of({
    issuer: ISSUER,
    audience: 'spotlight',
    subject: MAIN,
    claims: {},
  }),
  scopes: TokenScopes.named(['configure']),
  lifetime: TokenLifetime.ofMinutes(15),
  description: OidcTrustDescription.of(''),
  createdBy: UserId.of('admin_1'),
  createdAt: new Date('2026-09-01T09:00:00.000Z'),
};

const TRUST = OidcTrust.rehydrate({ ...SPEC, version: 0, grantVersion: 0 });

const OWNERLESS = OidcTrust.rehydrate({
  ...SPEC,
  workload: WorkloadRule.stored({
    issuer: ISSUER,
    audience: 'spotlight',
    subject: 'https://*',
    claims: {},
  }),
  version: 0,
  grantVersion: 0,
});

const CLAIMS: WorkloadClaims = {
  issuer: ISSUER,
  subject: MAIN,
  audiences: ['spotlight'],
  customClaims: {},
};

const exchanging = (
  over: {
    trust?: OidcTrust | null;
    claims?: WorkloadClaims | null;
    locked?: OidcTrust | null;
    adding?: Error;
  } = {},
) => {
  const add = vi.fn(async () => {
    if (over.adding) {
      throw over.adding;
    }
  });
  const warn = vi.fn();
  const recorder = scopeRecorder();
  const verifiedIn: (string | null)[] = [];
  const verify = vi.fn(async () => {
    verifiedIn.push(recorder.current());
    return over.claims === undefined ? CLAIMS : over.claims;
  });
  const handler = new ExchangeWorkloadTokenHandler(
    partial<OidcTrustRepository>({
      find: vi.fn(async () => (over.trust === undefined ? TRUST : over.trust)),
      findLocked: vi.fn(async () =>
        over.locked === undefined ? TRUST : over.locked,
      ),
    }),
    partial<WorkspaceTokenRepository>({ add }),
    { verify } satisfies WorkloadTokensPort,
    recorder.scope,
    { generate: () => 'token_1' },
    partial<TokenIssuer>({
      issue: () => ({ token: 'issued-token', hash: 'c'.repeat(64) }),
    }),
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<LoggerPort>({ warn }),
  );

  return {
    add,
    verify,
    warn,
    verifiedIn,
    exchange: (token = 'oidc-token') =>
      handler.execute(
        new ExchangeWorkloadTokenCommand('trust_1', token, Client.named('web')),
      ),
  };
};

describe('ExchangeWorkloadTokenHandler', () => {
  it('verifies the workload against the trust’s issuer and audience, and issues a token for it that expires as the token itself does', async () => {
    const { exchange, verify, add } = exchanging();

    expect(await exchange()).toEqual({
      token: 'issued-token',
      tokenId: 'token_1',
      workspaceId: 'ws_1',
      scopes: ['configure'],
      expiresAt: '2026-09-25T10:15:00.000Z',
    });
    expect(verify).toHaveBeenCalledWith('oidc-token', {
      issuer: ISSUER,
      audience: 'spotlight',
    });
    expect(add).toHaveBeenCalledOnce();
  });

  it('verifies the workload within the outbound scope of the trust’s workspace', async () => {
    const { exchange, verifiedIn } = exchanging();

    await exchange();

    expect(verifiedIn).toEqual(['ws_1']);
  });

  it('issues nothing through a trust that does not exist', async () => {
    const { exchange, verify } = exchanging({ trust: null });

    expect(await exchange()).toBeNull();
    expect(verify).not.toHaveBeenCalled();
  });

  it('issues nothing for a token its issuer did not sign', async () => {
    const { exchange, add } = exchanging({ claims: null });

    expect(await exchange()).toBeNull();
    expect(add).not.toHaveBeenCalled();
  });

  it('issues nothing for a workload the trust does not match', async () => {
    const { exchange, add } = exchanging({
      claims: { ...CLAIMS, subject: 'repo:acme/platform:pull_request' },
    });

    expect(await exchange()).toBeNull();
    expect(add).not.toHaveBeenCalled();
  });

  it('issues nothing through an older trust whose subject names no owner, and logs why', async () => {
    const { exchange, add, warn } = exchanging({
      trust: OWNERLESS,
      claims: { ...CLAIMS, subject: 'https://acme.example/ci' },
    });

    expect(await exchange()).toBeNull();
    expect(add).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      { trustId: 'trust_1', workspaceId: 'ws_1' },
      'OIDC trust github-main issues no tokens, because its subject names no owner before the *.',
    );
  });

  it('logs nothing about such a trust for a token its issuer did not sign', async () => {
    const { exchange, warn } = exchanging({ trust: OWNERLESS, claims: null });

    expect(await exchange()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs nothing for a trust that names an owner', async () => {
    const { exchange, warn } = exchanging();

    await exchange();

    expect(warn).not.toHaveBeenCalled();
  });

  it('issues nothing through a trust deleted, or changed to deny the workload, while it was verified', async () => {
    expect(await exchanging({ locked: null }).exchange()).toBeNull();
    expect(
      await exchanging({
        locked: OidcTrust.rehydrate({
          ...SPEC,
          workload: WorkloadRule.of({
            issuer: ISSUER,
            audience: 'spotlight',
            subject: 'repo:acme/platform:pull_request',
            claims: {},
          }),
          version: 1,
          grantVersion: 1,
        }),
      }).exchange(),
    ).toBeNull();
  });

  it('issues nothing into a workspace deleted while it issued', async () => {
    expect(
      await exchanging({
        adding: new NoSuchWorkspaceError('ws_1'),
      }).exchange(),
    ).toBeNull();
  });

  it('issues nothing for an empty token', async () => {
    const { exchange, verify } = exchanging();

    expect(await exchange('  ')).toBeNull();
    expect(verify).not.toHaveBeenCalled();
  });
});
