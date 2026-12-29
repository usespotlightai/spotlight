import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { ConnectionChoice } from '@integrations/domain/services/connection-choice';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const LINEAR = IntegrationKey.of('linear');
const ALICE = UserId.of('user_alice');
const NOW = new Date('2026-10-05T10:00:00.000Z');

const integration = (
  actsAs = ActsAs.requester(),
  tokenGoesTo = goingTo('https://api.linear.app'),
) =>
  Integration.of({
    key: LINEAR,
    apiSpecs: ['mcp'],
    name: 'Linear',
    connectsOver: 'oauth2',
    actsAs,
    tokenGoesTo,
  });

const connected = (owner: ConnectionOwner, expiresAt: Date | null = null) =>
  IntegrationConnection.connectFrom({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    integration: LINEAR,
    owner,
    client: OAuth2ClientId.of('client_1'),
    tokens: OAuthTokens.of({
      accessToken: 'lin-1',
      refreshToken: 'lin-r-1',
      expiresAt,
    }),
    agreed: goingTo('https://api.linear.app').refreshingAt(
      'https://api.linear.app/oauth/token',
    ),
    at: new Date('2026-09-01T00:00:00.000Z'),
  });

describe('ConnectionChoice', () => {
  describe('forUnrequestedCall', () => {
    it('acts with the team’s connection for a call no person requested, whatever the integration acts as', () => {
      for (const actsAs of [ActsAs.team(), ActsAs.requester()]) {
        expect(
          ConnectionChoice.forUnrequestedCall(integration(actsAs)),
        ).toEqual(ConnectionOwner.team());
      }
    });

    it('needs no connection for an integration that takes none', () => {
      expect(
        ConnectionChoice.forUnrequestedCall(
          Integration.of({
            key: LINEAR,
            connectsOver: null,
            apiSpecs: ['mcp'],
          }),
        ),
      ).toBeNull();
    });
  });

  describe('choose', () => {
    it('takes the team’s connection for an integration that acts as the team, whoever requested it', () => {
      for (const personId of [ALICE, null]) {
        expect(
          ConnectionChoice.choose(integration(ActsAs.team()), {
            personId,
            member: false,
          }),
        ).toEqual({ kind: 'owner', owner: ConnectionOwner.team() });
      }
    });

    it('takes the requester’s own connection when they are on the team', () => {
      const chosen = ConnectionChoice.choose(integration(), {
        personId: ALICE,
        member: true,
      });

      expect(chosen.kind === 'owner' && chosen.owner.personId).toEqual(ALICE);
    });

    it('wants a requester where nobody started the task', () => {
      const chosen = ConnectionChoice.choose(integration(), {
        personId: null,
        member: false,
      });

      expect(chosen.kind === 'missing' && chosen.missing.because).toBe(
        'no-requester',
      );
    });

    it('denies a requester who is no longer on the team', () => {
      const chosen = ConnectionChoice.choose(integration(), {
        personId: ALICE,
        member: false,
      });

      expect(chosen.kind === 'missing' && chosen.missing.because).toBe(
        'not-a-member',
      );
    });
  });

  describe('usable', () => {
    const ALICES = ConnectionOwner.person(ALICE);
    const using = (
      found: IntegrationConnection | null,
      needs: string | null = 'https://api.linear.app',
      named: TokenDestinations = goingTo('https://api.linear.app'),
      at: Date = NOW,
    ) =>
      ConnectionChoice.usable(
        integration(ActsAs.requester(), named),
        ALICES,
        found,
        needs,
        at,
      );

    it('asks the person to connect when they have not, never falling back to the team', () => {
      const missing = using(null);

      expect(missing?.because).toBe('not-connected');
      expect(missing?.personId).toEqual(ALICE);
      expect(missing?.integrationName).toBe('Linear');
    });

    it('asks the person to connect again once the refresh of their token failed', () => {
      const read = connected(ALICES);
      const failed = read.refreshFailedFor(read, NOW);

      expect(using(failed)?.because).toBe('refresh-failed');
    });

    it('uses a person’s connection they own', () => {
      expect(using(connected(ALICES))).toBeNull();
    });

    it('lets the team go on without a connection, as it always has', () => {
      expect(
        ConnectionChoice.usable(
          integration(ActsAs.team()),
          ConnectionOwner.team(),
          null,
          'https://files.example.com',
          NOW,
        ),
      ).toBeNull();
    });

    it('asks the person to connect again for a server they did not agree to, and for no other one', () => {
      const connection = connected(ALICES);

      expect(using(connection, 'https://files.example.com')).toMatchObject({
        because: 'new-host',
        host: 'files.example.com',
      });
      expect(using(connection, null)).toBeNull();
    });

    it('goes on after the token address changed until the token is over, and then asks', () => {
      const over = new Date('2026-10-05T11:00:00.000Z');
      const connection = connected(ALICES, over);
      const changed = goingTo('https://api.linear.app').refreshingAt(
        'https://sign-in.example.com/token',
      );
      const needs = 'https://api.linear.app';

      expect(using(connection, needs, changed)).toBeNull();
      expect(using(connection, needs, changed, over)).toMatchObject({
        because: 'new-host',
        host: 'sign-in.example.com',
      });
      expect(
        using(
          connection,
          needs,
          changed.refreshingAt('https://api.linear.app/v2/token'),
          over,
        ),
      ).toMatchObject({ host: 'https://api.linear.app/v2/token' });
    });
  });
});
