import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { IntegrationConnected } from '@integrations/domain/events/integration-connected.event';
import { RefreshClaimedError } from '@integrations/domain/exceptions/refresh-claimed.error';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthScope } from '@integrations/domain/value-objects/oauth-scope.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { RefreshClaim } from '@integrations/domain/value-objects/refresh-claim.vo';
import { RefreshToken } from '@integrations/domain/value-objects/refresh-token.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const SLACK = IntegrationKey.of('slack');
const NOW = new Date('2026-09-07T10:00:00.000Z');

const tokens = (over: Partial<Parameters<typeof OAuthTokens.of>[0]> = {}) =>
  OAuthTokens.of({
    accessToken: 'xoxb-1',
    refreshToken: 'xoxe-1',
    expiresAt: new Date('2026-09-07T11:00:00.000Z'),
    scopes: ['chat:write'],
    linkedAccount: 'Acme',
    ...over,
  });

const rehydrated = (
  over: {
    expiresAt?: Date | null;
    refreshToken?: string | null;
    agreed?: TokenDestinations;
    refreshFailedAt?: Date | null;
  } = {},
) =>
  IntegrationConnection.rehydrate({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TEAM,
    integration: SLACK,
    owner: ConnectionOwner.team(),
    client: OAuth2ClientId.of('client_1'),
    accessToken: AccessToken.of('xoxb-old'),
    refreshToken: RefreshToken.maybe(
      'refreshToken' in over ? over.refreshToken : 'xoxe-old',
    ),
    expiresAt: over.expiresAt ?? null,
    scopes: [OAuthScope.of('chat:write')],
    linkedAccount: 'Acme',
    refreshFailedAt: over.refreshFailedAt ?? null,
    refreshClaim: null,
    agreed: over.agreed ?? null,
    version: 3,
    connectedAt: new Date('2026-09-01T00:00:00.000Z'),
  });

const TOKEN_URL = 'https://slack.com/api/oauth.v2.access';

describe('IntegrationConnection', () => {
  it('keeps what its owner agreed to through a refresh, and settles the address that was not known before', () => {
    const agreed = goingTo('https://slack.com');
    const refreshed = rehydrated({ agreed }).refreshedWith(tokens(), TOKEN_URL);

    expect(refreshed.agreed?.origins).toEqual(['https://slack.com']);
    expect(refreshed.agreed?.allowRefreshAt(TOKEN_URL, null)).toBe(true);
    expect(
      refreshed.agreed?.allowRefreshAt('https://other.example/token', null),
    ).toBe(false);
  });

  it('names a token address that was written out where none was known, once the token is over', () => {
    const connection = rehydrated({
      agreed: goingTo('https://slack.com'),
      expiresAt: NOW,
    });
    const named = goingTo('https://slack.com').refreshingAt(
      'https://other.example/token',
    );

    expect(
      connection.hostNotAgreed(
        named,
        'https://slack.com/api',
        new Date(NOW.getTime() - 1),
      ),
    ).toBeNull();
    expect(connection.hostNotAgreed(named, 'https://slack.com/api', NOW)).toBe(
      'other.example',
    );
  });

  it('takes what its owner agrees to now when connected again', () => {
    const again = rehydrated({
      agreed: goingTo('https://slack.com'),
    }).reconnectedWith(
      tokens(),
      OAuth2ClientId.of('client_1'),
      goingTo('https://files.slack.com'),
      NOW,
    );

    expect(again.agreed?.origins).toEqual(['https://files.slack.com']);
  });

  it('announces the integration was connected when first connected', () => {
    const connection = IntegrationConnection.connectFrom({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TEAM,
      integration: SLACK,
      owner: ConnectionOwner.team(),
      client: OAuth2ClientId.of('client_1'),
      tokens: tokens(),
      agreed: goingTo('https://api.linear.app'),
      at: new Date('2026-09-01T00:00:00.000Z'),
    });

    expect(connection.pullEvents().map((each) => each.kind)).toEqual([
      'integration.connected',
    ]);
    expect(connection.accessToken.value).toBe('xoxb-1');
    expect(connection.linkedAccount).toBe('Acme');
    expect(connection.isNew).toBe(true);
  });

  it('never says its token aloud', () => {
    const connection = rehydrated();

    expect(JSON.stringify({ token: connection.accessToken })).not.toContain(
      'xoxb',
    );
    expect(String(connection.accessToken)).not.toContain('xoxb');
  });

  it('is not a happening to read one back from where it was stored', () => {
    expect(rehydrated().pullEvents()).toEqual([]);
  });

  it('needs a refresh when the token is near its end and can be refreshed', () => {
    expect(
      rehydrated({
        expiresAt: new Date('2026-09-07T10:04:00.000Z'),
      }).needsRefresh(NOW),
    ).toBe(true);
  });

  it('needs no refresh while there is comfortable time left', () => {
    expect(
      rehydrated({
        expiresAt: new Date('2026-09-07T11:00:00.000Z'),
      }).needsRefresh(NOW),
    ).toBe(false);
  });

  it('needs no refresh without a refresh token, or without an expiry', () => {
    expect(
      rehydrated({
        expiresAt: new Date('2026-09-07T10:00:30.000Z'),
        refreshToken: null,
      }).needsRefresh(NOW),
    ).toBe(false);
    expect(rehydrated({ expiresAt: null }).needsRefresh(NOW)).toBe(false);
  });

  it('takes the fresh tokens when refreshed', () => {
    const refreshed = rehydrated().refreshedWith(
      tokens({
        accessToken: 'xoxb-2',
        refreshToken: 'xoxe-2',
        linkedAccount: 'Acme 2',
      }),
      TOKEN_URL,
    );

    expect(refreshed.accessToken.value).toBe('xoxb-2');
    expect(refreshed.refreshToken?.value).toBe('xoxe-2');
    expect(refreshed.linkedAccount).toBe('Acme 2');
    expect(refreshed.version).toBe(3);
  });

  it('keeps the old refresh token and linked account when the service reissues neither', () => {
    const refreshed = rehydrated().refreshedWith(
      tokens({
        accessToken: 'xoxb-2',
        refreshToken: null,
        linkedAccount: null,
      }),
      TOKEN_URL,
    );

    expect(refreshed.refreshToken?.value).toBe('xoxe-old');
    expect(refreshed.linkedAccount).toBe('Acme');
  });

  it('a refresh keeps the same connection alive and announces nothing', () => {
    expect(
      rehydrated().refreshedWith(tokens(), TOKEN_URL).pullEvents(),
    ).toEqual([]);
  });

  it('remembers a failed refresh, and stops trying', () => {
    const expiring = rehydrated({
      expiresAt: new Date('2026-09-07T10:01:00.000Z'),
    });
    const failed = expiring.refreshFailedFor(expiring, NOW);

    expect(failed.refreshFailedAt).toEqual(NOW);
    expect(failed.needsRefresh(NOW)).toBe(false);
    expect(
      failed.refreshFailedFor(failed, new Date(NOW.getTime() + 1_000))
        .refreshFailedAt,
    ).toEqual(NOW);
  });

  it('cannot be read back without a version', () => {
    expect(() =>
      IntegrationConnection.rehydrate({
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TEAM,
        integration: SLACK,
        owner: ConnectionOwner.team(),
        client: OAuth2ClientId.of('client_1'),
        accessToken: AccessToken.of('x'),
        refreshToken: null,
        expiresAt: null,
        scopes: [],
        linkedAccount: null,
        refreshFailedAt: null,
        refreshClaim: null,
        agreed: null,
        version: 0,
        connectedAt: new Date('2026-09-01T00:00:00.000Z'),
      }),
    ).toThrow(InconsistentStateError);
  });

  it('announces whose connection it is, and in which workspace', () => {
    const connected = firstOf(
      IntegrationConnection.connectFrom({
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TEAM,
        integration: SLACK,
        owner: ConnectionOwner.person(UserId.of('user_1')),
        client: OAuth2ClientId.of('client_1'),
        tokens: tokens(),
        agreed: goingTo('https://api.linear.app'),
        at: new Date('2026-09-01T00:00:00.000Z'),
      })
        .pullEvents()
        .filter((each) => each instanceof IntegrationConnected),
    );

    expect(connected?.owner.personId?.value).toBe('user_1');
    expect(connected?.workspaceId.value).toBe('ws_1');
  });

  it('is a different connection for each owner of the same integration', () => {
    const team = rehydrated();
    const alice = IntegrationConnection.connectFrom({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TEAM,
      integration: SLACK,
      owner: ConnectionOwner.person(UserId.of('user_1')),
      client: OAuth2ClientId.of('client_1'),
      tokens: tokens(),
      agreed: goingTo('https://api.linear.app'),
      at: new Date('2026-09-01T00:00:00.000Z'),
    });

    expect(team.equals(alice)).toBe(false);
  });

  it('is claimed for refresh by one caller until the lease runs out', () => {
    const claimed = rehydrated().claimRefresh(NOW);

    expect(claimed.isClaimedAt(NOW)).toBe(true);
    expect(() => claimed.claimRefresh(NOW)).toThrow(RefreshClaimedError);
    expect(claimed.isClaimedAt(new Date(NOW.getTime() + 30_000))).toBe(false);
    expect(
      claimed
        .claimRefresh(new Date(NOW.getTime() + 30_000))
        .isClaimedAt(new Date(NOW.getTime() + 30_001)),
    ).toBe(true);
  });

  it('needs no refresh while someone else refreshes it', () => {
    const near = rehydrated({
      expiresAt: new Date('2026-09-07T10:04:00.000Z'),
    });

    expect(near.claimRefresh(NOW).needsRefresh(NOW)).toBe(false);
  });

  it('cannot be claimed without a refresh token', () => {
    expect(() => rehydrated({ refreshToken: null }).claimRefresh(NOW)).toThrow(
      InconsistentStateError,
    );
  });

  it('drops the claim once refreshed, failed or released', () => {
    const claimed = rehydrated().claimRefresh(NOW);

    expect(claimed.refreshedWith(tokens(), TOKEN_URL).isClaimedAt(NOW)).toBe(
      false,
    );
    expect(claimed.refreshFailedFor(claimed, NOW).isClaimedAt(NOW)).toBe(false);
    expect(claimed.refreshReleasedBy(claimed).isClaimedAt(NOW)).toBe(false);
  });

  it('keeps the claim of a later caller when an earlier one gives back its own', () => {
    const later = new Date(NOW.getTime() + 30_000);
    const first = rehydrated().claimRefresh(NOW);
    const second = first.claimRefresh(later);

    expect(second.refreshReleasedBy(first).isClaimedAt(later)).toBe(true);
    expect(second.refreshReleasedBy(second).isClaimedAt(later)).toBe(false);
  });

  it('counts a refusal that comes late only if nobody else refreshes, and nobody did since', () => {
    const later = new Date(NOW.getTime() + 30_000);
    const first = rehydrated().claimRefresh(NOW);
    const second = first.claimRefresh(later);
    const renewed = second.refreshedWith(
      tokens({ accessToken: 'xoxb-2', refreshToken: null }),
      TOKEN_URL,
    );

    expect(second.refreshFailedFor(first, later)).toBe(second);
    expect(renewed.refreshFailedFor(first, later)).toBe(renewed);
    expect(second.refreshFailedFor(second, later).usable).toBe(false);
    expect(first.refreshFailedFor(first, later).usable).toBe(false);
    expect(
      second.refreshReleasedBy(second).refreshFailedFor(first, later).usable,
    ).toBe(false);
  });

  it('knows when the stored connection was made, also once it is connected again', () => {
    const connection = rehydrated();
    const again = connection.reconnectedWith(
      tokens(),
      OAuth2ClientId.of('client_1'),
      goingTo('https://slack.com'),
      NOW,
    );

    expect(again.connectedAt).toEqual(NOW);
    expect(again.connectedAtAsRead).toEqual(connection.connectedAt);
  });

  it('knows whether the token the service did not accept is still the one it has', () => {
    const connection = rehydrated();

    expect(connection.hasToken(AccessToken.of('xoxb-old'))).toBe(true);
    expect(
      connection
        .refreshedWith(tokens({ accessToken: 'xoxb-2' }), TOKEN_URL)
        .hasToken(AccessToken.of('xoxb-old')),
    ).toBe(false);
  });

  it('is unusable once its refresh failed', () => {
    expect(rehydrated().usable).toBe(true);
    expect(rehydrated().refreshFailedFor(rehydrated(), NOW).usable).toBe(false);
  });

  it('remembers the OAuth client it was made through, and takes the new one when connected again', () => {
    const connection = rehydrated();
    const again = connection.reconnectedWith(
      tokens(),
      OAuth2ClientId.of('client_2'),
      goingTo(),
      NOW,
    );

    expect(connection.madeThrough(OAuth2ClientId.of('client_1'))).toBe(true);
    expect(connection.madeThrough(OAuth2ClientId.of('client_2'))).toBe(false);
    expect(again.madeThrough(OAuth2ClientId.of('client_2'))).toBe(true);
  });

  it('takes new tokens when connected again, clearing a failed refresh and a claim, and says so', () => {
    const at = new Date('2026-09-08T10:00:00.000Z');
    const reconnected = rehydrated({ refreshFailedAt: NOW }).reconnectedWith(
      tokens({ accessToken: 'xoxb-new' }),
      OAuth2ClientId.of('client_2'),
      goingTo('https://slack.com'),
      at,
    );

    expect(reconnected.accessToken.value).toBe('xoxb-new');
    expect(reconnected.usable).toBe(true);
    expect(reconnected.refreshClaim).toBeNull();
    expect(reconnected.connectedAt).toEqual(at);
    expect(reconnected.version).toBe(3);
    expect(reconnected.pullEvents().map((each) => each.kind)).toEqual([
      'integration.connected',
    ]);
    expect(
      rehydrated()
        .claimRefresh(NOW)
        .reconnectedWith(tokens(), OAuth2ClientId.of('client_1'), goingTo(), at)
        .refreshClaim,
    ).toBeNull();
  });

  it('applies a refresh only to the refresh token it was made from', () => {
    expect(rehydrated().refreshesWith(RefreshToken.of('xoxe-old'))).toBe(true);
    expect(rehydrated().refreshesWith(RefreshToken.of('xoxe-other'))).toBe(
      false,
    );
  });

  it('cannot be read back claimed without a refresh token', () => {
    expect(() =>
      IntegrationConnection.rehydrate({
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TEAM,
        integration: SLACK,
        owner: ConnectionOwner.team(),
        client: OAuth2ClientId.of('client_1'),
        accessToken: AccessToken.of('x'),
        refreshToken: null,
        expiresAt: null,
        scopes: [],
        linkedAccount: null,
        refreshFailedAt: null,
        refreshClaim: RefreshClaim.until(NOW),
        agreed: null,
        version: 1,
        connectedAt: new Date('2026-09-01T00:00:00.000Z'),
      }),
    ).toThrow(InconsistentStateError);
  });
});
