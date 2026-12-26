import { OidcTrust } from '@identity/domain/aggregates/oidc-trust.aggregate';
import { WorkspaceTokenExpired } from '@identity/domain/events/workspace-token-expired.event';
import { WorkspaceTokenIssued } from '@identity/domain/events/workspace-token-issued.event';
import { OidcTrustVersionConflictError } from '@identity/domain/exceptions/oidc-trust-version-conflict.error';
import { ScopesExceedCallerError } from '@identity/domain/exceptions/scopes-exceed-caller.error';
import { WorkloadNotMatchedError } from '@identity/domain/exceptions/workload-not-matched.error';
import { OidcTrustDescription } from '@identity/domain/value-objects/oidc-trust-description.vo';
import { OidcTrustId } from '@identity/domain/value-objects/oidc-trust-id.vo';
import { OidcTrustKey } from '@identity/domain/value-objects/oidc-trust-key.vo';
import { ScopeCeiling } from '@identity/domain/value-objects/scope-ceiling.vo';
import { TokenLifetime } from '@identity/domain/value-objects/token-lifetime.vo';
import { TokenScopes } from '@identity/domain/value-objects/token-scopes.vo';
import { WorkloadRule } from '@identity/domain/value-objects/workload-rule.vo';
import { WorkspaceTokenId } from '@identity/domain/value-objects/workspace-token-id.vo';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkloadClaims } from '@shared-kernel/domain/value-objects/workload-claims.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-25T10:00:00.000Z');
const ID = OidcTrustId.of('trust_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const ADMIN = UserId.of('admin_1');
const BY = changeActorIn('ws_1');
const ISSUER = 'https://token.actions.githubusercontent.com';
const MAIN = 'repo:acme/platform:ref:refs/heads/main';

const spec = (
  over: Partial<{ key: string; scopes: string[]; minutes: number }> = {},
) => ({
  key: OidcTrustKey.of(over.key ?? 'github-main'),
  workload: WorkloadRule.of({
    issuer: ISSUER,
    audience: 'spotlight',
    subject: MAIN,
    claims: {},
  }),
  scopes: TokenScopes.named(over.scopes ?? ['configure', 'secrets']),
  lifetime: TokenLifetime.ofMinutes(over.minutes ?? 15),
  description: OidcTrustDescription.of(''),
});

const stored = (version = 2, grantVersion = version) =>
  OidcTrust.rehydrate({
    ...spec(),
    id: ID,
    workspaceId: WORKSPACE,
    createdBy: ADMIN,
    createdAt: NOW,
    version,
    grantVersion,
  });

const workload = (subject = MAIN): WorkloadClaims => ({
  issuer: ISSUER,
  subject,
  audiences: ['spotlight'],
  customClaims: {},
});

const issuedToken = (trust = stored(), claims = workload()) =>
  trust.issueFor(claims, {
    id: WorkspaceTokenId.of('token_9'),
    hash: TokenHash.of('b'.repeat(64)),
    now: NOW,
    client: Client.named('terraform-provider/0.2.0'),
  });

describe('OidcTrust', () => {
  it('says it was created, by whom, and remembers who created it', () => {
    const created = OidcTrust.create({
      ...spec(),
      id: ID,
      workspaceId: WORKSPACE,
      createdBy: ADMIN,
      scopeCeiling: ScopeCeiling.unlimited,
      by: BY,
      now: NOW,
    });

    expect(created.createdBy).toEqual(ADMIN);
    expect(created.pullEvents().map((each) => each.kind)).toEqual([
      'oidc-trust.created',
    ]);
  });

  it('issues a token that acts for whoever created it, through the trust, until its lifetime runs out', () => {
    const token = issuedToken();

    expect(token.issuedByTrustId).toEqual(ID);
    expect(token.name.value).toBe('github-main');
    expect(token.scopes.toString()).toBe('configure, secrets');
    expect(token.expiresAt).toEqual(new Date('2026-09-25T10:15:00.000Z'));
    expect(token.principal).toMatchObject({
      userId: ADMIN,
      grant: { issuedByTrustId: ID },
    });
    expect(token.isActiveAt(new Date('2026-09-25T10:14:59.000Z'))).toBe(true);
    expect(token.isActiveAt(new Date('2026-09-25T10:15:00.000Z'))).toBe(false);
  });

  it('records the exchange as the issued token itself, naming the trust and the workload', () => {
    const [issued] = issuedToken().pullEvents();

    if (!(issued instanceof WorkspaceTokenIssued)) {
      throw new Error('expected a WorkspaceTokenIssued');
    }
    expect(issued.change.by.actor).toMatchObject({
      principal: {
        grant: {
          tokenId: WorkspaceTokenId.of('token_9'),
          issuedByTrustId: ID,
        },
      },
    });
    expect(issued.change.recordedDetail).toEqual({
      trust: 'trust_1',
      subject: MAIN,
      scopes: ['configure', 'secrets'],
      expiresAt: '2026-09-25T10:15:00.000Z',
    });
  });

  it('issues nothing for a workload it does not match', () => {
    expect(() =>
      issuedToken(stored(), workload('repo:acme/platform:pull_request')),
    ).toThrow(WorkloadNotMatchedError);
  });

  it('still grants a token only while it grants what it did when the token was issued', () => {
    const token = issuedToken(stored(5, 2));

    expect(token.trustVersion).toBe(2);
    expect(stored(7, 2).stillGrants(token)).toBe(true);
    expect(stored(5, 3).stillGrants(token)).toBe(false);
    expect(
      stored(2).delete(ScopeCeiling.unlimited, BY).stillGrants(token),
    ).toBe(false);
  });

  it('changes nothing, and so cuts no token, when updated to what it already is', () => {
    const trust = stored();

    expect(trust.update(spec(), ScopeCeiling.unlimited, BY)).toBe(trust);
    expect(trust.pullEvents()).toEqual([]);
    expect(
      stored()
        .update(spec({ minutes: 5 }), ScopeCeiling.unlimited, BY)
        .pullEvents()
        .map((each) => each.kind),
    ).toEqual(['oidc-trust.updated']);
  });

  it('records an update that changes only the description, and keeps the new one', () => {
    const updated = stored().update(
      { ...spec(), description: OidcTrustDescription.of('Deploys main') },
      ScopeCeiling.unlimited,
      BY,
    );

    expect(updated.description.value).toBe('Deploys main');
    expect(updated.pullEvents().map((each) => each.kind)).toEqual([
      'oidc-trust.updated',
    ]);
  });

  it('still grants the tokens it issued when only its description changes', () => {
    const trust = stored();
    const token = issuedToken(trust);
    const described = trust.update(
      { ...spec(), description: OidcTrustDescription.of('Deploys main') },
      ScopeCeiling.unlimited,
      BY,
    );

    expect(described.grantVersion).toBe(trust.grantVersion);
    expect(described.stillGrants(token)).toBe(true);
  });

  it('cuts the tokens it issued when what it grants changes', () => {
    const trust = stored();
    const token = issuedToken(trust);

    for (const changed of [
      spec({ scopes: ['plan'] }),
      spec({ minutes: 5 }),
      {
        ...spec(),
        workload: WorkloadRule.of({
          issuer: ISSUER,
          audience: 'spotlight',
          subject: 'repo:acme/platform:pull_request',
          claims: {},
        }),
      },
    ]) {
      const updated = trust.update(changed, ScopeCeiling.unlimited, BY);

      expect(updated.grantVersion).toBe(trust.grantVersion + 1);
      expect(updated.stillGrants(token)).toBe(false);
    }
  });

  it('refuses to be read back at an impossible grant version', () => {
    expect(() => stored(2, -1)).toThrow(InconsistentStateError);
  });

  it('grants no scope beyond those of a token creating or updating it', () => {
    const defining = (scopes: string[]) =>
      OidcTrust.create({
        ...spec(),
        id: ID,
        workspaceId: WORKSPACE,
        createdBy: ADMIN,
        scopeCeiling: ScopeCeiling.withScopes(TokenScopes.named(scopes)),
        by: BY,
        now: NOW,
      });

    expect(() => defining(['configure', 'trusts'])).toThrow(
      ScopesExceedCallerError,
    );
    expect(defining(['configure', 'secrets', 'trusts']).scopes.toString()).toBe(
      'configure, secrets',
    );
    expect(() =>
      stored().update(
        spec({ scopes: ['plan'] }),
        ScopeCeiling.withScopes(TokenScopes.named(['configure', 'trusts'])),
        BY,
      ),
    ).toThrow(ScopesExceedCallerError);
    expect(
      stored()
        .update(
          spec({ scopes: ['plan'] }),
          ScopeCeiling.withScopes(
            TokenScopes.named(['configure', 'secrets', 'trusts']),
          ),
          BY,
        )
        .scopes.toString(),
    ).toBe('plan');
  });

  it('takes no workload that names no owner, not even the one it was stored with', () => {
    const text =
      'must name one owner in full before any *, as in repo:acme/*, organization:acme:* or https://acme.example/*';
    const ownerless = {
      ...spec(),
      workload: WorkloadRule.stored({
        issuer: ISSUER,
        audience: 'spotlight',
        subject: 'https://*',
        claims: {},
      }),
    };
    const older = OidcTrust.rehydrate({
      ...ownerless,
      id: ID,
      workspaceId: WORKSPACE,
      createdBy: ADMIN,
      createdAt: NOW,
      version: 2,
      grantVersion: 2,
    });

    expect(() =>
      OidcTrust.create({
        ...ownerless,
        id: ID,
        workspaceId: WORKSPACE,
        createdBy: ADMIN,
        scopeCeiling: ScopeCeiling.unlimited,
        by: BY,
        now: NOW,
      }),
    ).toThrow(text);
    expect(() =>
      stored().update(ownerless, ScopeCeiling.unlimited, BY),
    ).toThrow(text);
    expect(() => older.update(ownerless, ScopeCeiling.unlimited, BY)).toThrow(
      text,
    );
    expect(
      older.update(spec(), ScopeCeiling.unlimited, BY).matches(workload()),
    ).toBe(true);
  });

  it('is deleted only by a caller whose scope ceiling has every scope it grants', () => {
    expect(() =>
      stored().delete(
        ScopeCeiling.withScopes(TokenScopes.named(['plan', 'trusts'])),
        BY,
      ),
    ).toThrow(ScopesExceedCallerError);
    expect(
      stored().delete(
        ScopeCeiling.withScopes(
          TokenScopes.named(['configure', 'secrets', 'trusts']),
        ),
        BY,
      ).isDeleted,
    ).toBe(true);
  });

  it('keeps its key for life', () => {
    expect(() =>
      stored().update(
        spec({ key: 'github-release' }),
        ScopeCeiling.unlimited,
        BY,
      ),
    ).toThrow(ImmutableFieldError);
  });

  it('is written over only at the version it was read at', () => {
    expect(() => stored(2).assertVersion(1)).toThrow(
      OidcTrustVersionConflictError,
    );
  });

  it('matches nothing, and cannot change, once deleted', () => {
    const deleted = stored().delete(ScopeCeiling.unlimited, BY);

    expect(deleted.matches(workload())).toBe(false);
    expect(deleted.pullEvents().map((each) => each.kind)).toEqual([
      'oidc-trust.deleted',
    ]);
    expect(() => deleted.delete(ScopeCeiling.unlimited, BY)).toThrow(
      InconsistentStateError,
    );
  });
});

describe('an issued WorkspaceToken', () => {
  it('expires once its time ends, saying so without changing configuration', () => {
    const token = issuedToken();
    token.pullEvents();

    const expired = token.expire(new Date('2026-09-25T10:16:00.000Z'));

    expect(expired.isRevoked).toBe(true);
    expect(expired.pullEvents()).toEqual([
      new WorkspaceTokenExpired(token.id, token.workspaceId, token.name),
    ]);
  });

  it('does not expire while it is still valid', () => {
    expect(() => issuedToken().expire(NOW)).toThrow(InconsistentStateError);
  });

  it('is never described anew, since it is not configuration', () => {
    const token = issuedToken();

    expect(() =>
      token.update(
        {
          name: token.name,
          description: token.description,
          scopes: token.scopes,
          expiresAt: token.expiresAt,
        },
        BY,
      ),
    ).toThrow(ImmutableFieldError);
  });

  it('is revoked like any other token, saying so', () => {
    const token = issuedToken();
    token.pullEvents();

    const revoked = token.revoke(BY);

    expect(revoked.isRevoked).toBe(true);
    expect(revoked.pullEvents().map((each) => each.kind)).toEqual([
      'workspace-token.revoked',
    ]);
  });
});
