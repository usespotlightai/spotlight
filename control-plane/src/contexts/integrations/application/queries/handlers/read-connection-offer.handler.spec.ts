import type { ConfigurationAuditPort } from '@identity/application/ports/configuration-audit.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { OAuth2LinkingPort } from '@integrations/application/ports/oauth2-linking.port';
import { ReadConnectionOfferHandler } from '@integrations/application/queries/handlers/read-connection-offer.handler';
import { ReadConnectionOfferQuery } from '@integrations/application/queries/read-connection-offer.query';
import type {
  Connecting,
  ConnectingTo,
} from '@integrations/application/services/connecting.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import type { IntegrationConnectionRepository } from '@integrations/domain/repositories/integration-connection.repository';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import {
  agreedAsStored,
  goingTo,
} from '@integrations/integrations.tokens.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const ALICE = UserId.of('user_alice');
const BOB = UserId.of('user_bob');
const TEAM = TeamId.of('team_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const LINEAR = IntegrationKey.of('linear');
const TOKEN_URL = 'https://api.linear.app/oauth/token';
const CHANGED_AT = new Date('2026-10-05T10:00:00.000Z');

const connected = (
  agreed = goingTo('https://api.linear.app').refreshingAt(
    'https://api.linear.app/earlier',
  ),
) =>
  IntegrationConnection.connectFrom({
    workspaceId: WORKSPACE,
    teamId: TEAM,
    integration: LINEAR,
    owner: ConnectionOwner.person(ALICE),
    client: OAuth2ClientId.of('client_1'),
    tokens: OAuthTokens.of({ accessToken: 'lin-1' }),
    agreed,
    at: new Date('2026-09-01T00:00:00.000Z'),
  });

const reading = (
  over: {
    existing?: IntegrationConnection;
    changed?: boolean;
    discoveredAt?: string;
  } = {},
) => {
  const lastChangeBySomebody = vi.fn<
    ConfigurationAuditPort['lastChangeBySomebody']
  >(async () =>
    over.changed === false
      ? null
      : {
          seq: 1,
          resource: 'integration',
          resourceId: 'definition_1',
          key: 'linear',
          action: 'updated',
          by: { kind: 'person', userId: BOB.value },
          client: null,
          details: {},
          at: CHANGED_AT,
        },
  );

  return {
    lastChangeBySomebody,
    handler: new ReadConnectionOfferHandler(
      partial<Connecting>({
        to: async (): Promise<ConnectingTo> => ({
          viewer: ALICE,
          teamId: TEAM,
          workspaceId: WORKSPACE,
          owner: ConnectionOwner.person(ALICE),
          integration: Integration.of({
            key: LINEAR,
            name: 'Linear',
            apiSpecs: ['mcp'],
            connectsOver: 'oauth2',
            actsAs: ActsAs.requester(),
          }),
          definitionId: 'definition_1',
        }),
      }),
      partial<OAuth2LinkingPort>({
        offerOf: async () => ({
          goesTo: goingTo(
            'https://api.linear.app',
            'https://files.example.com',
          ).refreshingAt(TOKEN_URL),
          tokenUrl: TOKEN_URL,
          discoveredAt: over.discoveredAt ?? null,
          authorize: 'https://linear.app/oauth/authorize',
          scopes: ['read'],
        }),
      }),
      partial<IntegrationConnectionRepository>({
        of: async () => over.existing ?? null,
      }),
      agreedAsStored,
      partial<ConfigurationAuditPort>({ lastChangeBySomebody }),
      partial<PersonReaderPort>({
        findMany: async () =>
          new Map([[BOB.value, { id: BOB, name: 'Bob', image: null }]]),
      }),
    ),
  };
};

const query = new ReadConnectionOfferQuery(
  TEAM.value,
  'linear',
  ALICE.value,
  'requester',
);

describe('ReadConnectionOfferHandler', () => {
  it('says where the access goes, and who changed the integration last', async () => {
    const { handler, lastChangeBySomebody } = reading();

    expect(await handler.execute(query)).toEqual({
      integration: 'linear',
      name: 'Linear',
      owner: 'person',
      changedBy: 'Bob',
      changedAt: CHANGED_AT,
      servers: [
        { origin: 'https://api.linear.app', added: false },
        { origin: 'https://files.example.com', added: false },
      ],
      authorizeUrl: 'https://linear.app/oauth/authorize',
      tokenUrl: TOKEN_URL,
      tokenUrlAdded: false,
      scopes: ['read'],
    });
    expect(lastChangeBySomebody).toHaveBeenCalledWith(
      WORKSPACE,
      'integration',
      'definition_1',
    );
  });

  it('marks what the connection there is now was not made for', async () => {
    const { handler } = reading({ existing: connected() });

    expect(await handler.execute(query)).toMatchObject({
      servers: [
        { origin: 'https://api.linear.app', added: false },
        { origin: 'https://files.example.com', added: true },
      ],
      tokenUrlAdded: true,
    });
  });

  it('marks a token address that was not known before, but for one that an agreed server names itself', async () => {
    const existing = connected(goingTo('https://api.linear.app'));

    expect(await reading({ existing }).handler.execute(query)).toMatchObject({
      tokenUrlAdded: true,
    });
    expect(
      await reading({
        existing,
        discoveredAt: 'https://api.linear.app/mcp',
      }).handler.execute(query),
    ).toMatchObject({ tokenUrlAdded: false });
    expect(
      await reading({
        existing,
        discoveredAt: 'https://files.example.com/mcp',
      }).handler.execute(query),
    ).toMatchObject({ tokenUrlAdded: true });
  });

  it('names nobody where no change is recorded', async () => {
    const { handler } = reading({ changed: false });

    expect(await handler.execute(query)).toMatchObject({
      changedBy: null,
      changedAt: null,
    });
  });
});
