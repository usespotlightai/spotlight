import { randomUUID } from 'node:crypto';

import type {
  TeamWorkspaceMembership,
  WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import { DrizzleConfigurationAudit } from '@identity/infrastructure/persistence/drizzle/configuration-audit';
import { FinishOAuth2ConnectionCommand } from '@integrations/application/commands/finish-oauth2-connection.command';
import { FinishOAuth2ConnectionHandler } from '@integrations/application/commands/handlers/oauth2-connection.handler';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import type { OAuth2LinkingPort } from '@integrations/application/ports/oauth2-linking.port';
import {
  AgreedDestinations,
  type Settled,
} from '@integrations/application/services/agreed-destinations.service';
import { ConnectionRefresh } from '@integrations/application/services/connection-refresh.service';
import { DeleteTeamIntegrations } from '@integrations/application/services/delete-team-integrations.service';
import { MemberConnections } from '@integrations/application/services/member-connections.service';
import { RefreshConnections } from '@integrations/application/services/refresh-connections.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { OAuth2ClientRegistration } from '@integrations/domain/aggregates/oauth2-client-registration.aggregate';
import { IntegrationConnectionVersionConflictError } from '@integrations/domain/exceptions/integration-connection-version-conflict.error';
import { OAuth2ClientRegistrationVersionConflictError } from '@integrations/domain/exceptions/oauth2-client-registration-version-conflict.error';
import type { HookDefinitionRepository } from '@integrations/domain/repositories/hook-definition.repository';
import type { InferredOutputSchemaRepository } from '@integrations/domain/repositories/inferred-output-schema.repository';
import type { IntegrationConnectionRepository } from '@integrations/domain/repositories/integration-connection.repository';
import type { IntegrationDefinitionRepository } from '@integrations/domain/repositories/integration-definition.repository';
import type { OAuth2ClientRegistrationRepository } from '@integrations/domain/repositories/oauth2-client-registration.repository';
import type { PersonToolPolicyRepository } from '@integrations/domain/repositories/person-tool-policy.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { OAuth2Endpoint } from '@integrations/domain/value-objects/oauth2-endpoint.vo';
import { DrizzleConnectedIntegrations } from '@integrations/infrastructure/persistence/drizzle/readers/connected-integrations.reader';
import { DrizzleIntegrationConnectionRoster } from '@integrations/infrastructure/persistence/drizzle/readers/integration-connection-roster.reader';
import { DrizzleIntegrationConnections } from '@integrations/infrastructure/persistence/drizzle/repositories/integration-connections.repository';
import { DrizzleOAuth2ClientRegistrations } from '@integrations/infrastructure/persistence/drizzle/repositories/oauth2-client-registrations.repository';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Credential } from '@secrets/application/contracts/credential.contract';
import type { CredentialEncryptionPort } from '@secrets/application/ports/credential-encryption.port';
import { WorkspaceCredentialEncryption } from '@secrets/infrastructure/crypto/workspace-credential-encryption';
import { WorkspaceKeys } from '@secrets/infrastructure/crypto/workspace-keys';
import { LocalKeyManagement } from '@secrets/infrastructure/kms/local-key-management';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { itemAt, firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { ConfigurationChange } from '@shared-kernel/domain/value-objects/configuration-change.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ConnectionAsk } from '@work/domain/value-objects/connection-ask.vo';
import { IntegrationName } from '@work/domain/value-objects/integration-name.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const NOW = new Date('2026-10-05T10:00:00.000Z');
const LINEAR = IntegrationKey.of('linear');

const labelled: CredentialEncryptionPort = {
  ready: async () => {},
  encrypt: async (_workspaceId, label, credential) =>
    Buffer.from(`${label}\n${credential.revealed()}`).toString('base64'),
  decrypt: async (_workspaceId, label, ciphertext) => {
    const parts = Buffer.from(ciphertext, 'base64')
      .toString('utf8')
      .split('\n');
    const encryptedFor = itemAt(parts, 0);
    const plain = itemAt(parts, 1);

    if (encryptedFor !== label) {
      throw new Error(`encrypted for ${encryptedFor}, decrypted as ${label}`);
    }

    return Credential.of(plain ?? '');
  },
};

let database: TestDatabase;
let db: DrizzleDatabase;
let connections: DrizzleIntegrationConnections;
let registrations: DrizzleOAuth2ClientRegistrations;
let tasks: DrizzleTaskRepository;

beforeAll(async () => {
  database = await openDatabase('integration_connections');
  db = database.db;
  const context = new DrizzleContext(db);
  connections = new DrizzleIntegrationConnections(
    context,
    { dispatch: async () => {} },
    labelled,
  );
  registrations = new DrizzleOAuth2ClientRegistrations(context, labelled);
  tasks = new DrizzleTaskRepository(context, { dispatch: async () => {} });
}, 60_000);

afterAll(async () => {
  await database.close();
});

const connection = (
  teamId: TeamId,
  owner: ConnectionOwner,
  accessToken: string,
  workspaceId = WorkspaceId.of('ws_1'),
  at = new Date('2026-09-01T00:00:00.000Z'),
) =>
  IntegrationConnection.connectFrom({
    workspaceId,
    teamId,
    integration: LINEAR,
    owner,
    client: OAuth2ClientId.of('client_1'),
    tokens: OAuthTokens.of({
      accessToken,
      refreshToken: `${accessToken}-refresh`,
      expiresAt: new Date('2026-10-05T11:00:00.000Z'),
      linkedAccount: `@${accessToken}`,
    }),
    agreed: goingTo('https://api.linear.app'),
    at,
  });

// As a server of the version before stores it.
const fromBefore = async (teamId: TeamId) => {
  await connections.save(connection(teamId, ConnectionOwner.team(), 'team'));
  await db
    .update(schema.integrationConnection)
    .set({ agreedOrigins: null, agreedTokenUrl: null })
    .where(eq(schema.integrationConnection.teamId, teamId.value));
};

const silent: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

// Another server that starts, with a database connection of its own. It has read what is undecided, and settles it when it is called.
const startingAnother = async (
  teamId: TeamId,
): Promise<() => Promise<Settled>> => {
  const theirs = new DrizzleIntegrationConnections(
    new DrizzleContext(db),
    { dispatch: async () => {} },
    labelled,
  );
  const ofThisTeam = await theirs.undecidedOf(teamId, LINEAR);

  const destinations = new AgreedDestinations(
    partial<IntegrationConnectionRepository>({
      undecided: async () => ofThisTeam,
      undecidedOf: (...of) => theirs.undecidedOf(...of),
      agree: (...agreement) => theirs.agree(...agreement),
    }),
    partial<OAuth2ClientRegistrationRepository>({ of: async () => null }),
    partial<DefinedIntegrationsPort>({ ofTeam: async () => [] }),
    partial<IntegrationRuntimePort>({
      integrations: () => [
        Integration.of({
          key: LINEAR,
          apiSpecs: ['mcp'],
          connectsOver: 'oauth2',
          tokenGoesTo: goingTo('https://api.linear.app'),
        }),
      ],
    }),
    silent,
  );

  return () => destinations.settleAll();
};

const settledByAnother = async (teamId: TeamId): Promise<Settled> =>
  (await startingAnother(teamId))();

describe('integration connections stored per owner', () => {
  it('stores what the owner agreed to, and finds the connections from before that was stored', async () => {
    const teamId = TeamId.of(randomUUID());
    const alice = ConnectionOwner.person(UserId.of('user_alice'));
    const undecided = async () =>
      (await connections.undecided()).filter((each) =>
        each.teamId.equals(teamId),
      );

    await connections.save(connection(teamId, ConnectionOwner.team(), 'team'));
    await connections.save(connection(teamId, alice, 'alice'));
    expect(await undecided()).toEqual([]);

    // As a server of the version before stores it.
    await db
      .update(schema.integrationConnection)
      .set({ agreedOrigins: null, agreedTokenUrl: null })
      .where(
        and(
          eq(schema.integrationConnection.teamId, teamId.value),
          eq(schema.integrationConnection.owner, alice.key),
        ),
      );

    expect(await undecided()).toEqual([
      {
        teamId,
        integration: LINEAR,
        owner: alice,
        client: OAuth2ClientId.of('client_1'),
        version: 1,
      },
    ]);
    expect(await connections.undecidedOf(teamId, LINEAR)).toHaveLength(1);
    expect(
      await connections.undecidedOf(teamId, IntegrationKey.of('slack')),
    ).toEqual([]);

    const stale = present(await connections.of(teamId, LINEAR, alice));
    expect(stale.agreed).toBeNull();

    expect(
      await connections.agree(stale, goingTo('https://api.linear.app')),
    ).toBe(true);

    const decided = present(await connections.of(teamId, LINEAR, alice));
    // The first agreement stays, for a copy from before and for one from now.
    for (const copy of [stale, decided]) {
      expect(
        await connections.agree(copy, goingTo('https://other.example')),
      ).toBe(false);
    }

    const { agreed, version, accessToken } = present(
      await connections.of(teamId, LINEAR, alice),
    );
    expect(version).toBe(stale.version + 1);
    expect(accessToken.value).toBe('alice');
    expect(agreed?.origins).toEqual(['https://api.linear.app']);
    expect(agreed?.tokenUrl).toBeNull();
    expect(await undecided()).toEqual([]);
  });

  it('decides nothing from a copy that somebody wrote over since', async () => {
    const teamId = TeamId.of(randomUUID());
    const team = ConnectionOwner.team();
    await fromBefore(teamId);
    const stale = present(await connections.of(teamId, LINEAR, team));

    await connections.save(stale.claimRefresh(NOW));

    expect(
      await connections.agree(stale, goingTo('https://api.linear.app')),
    ).toBe(false);
    expect(await connections.undecidedOf(teamId, LINEAR)).toMatchObject([
      { version: stale.version + 1 },
    ]);
  });

  it('keeps the tokens of a person who connects while another server settles their connection', async () => {
    const teamId = TeamId.of(randomUUID());
    await fromBefore(teamId);
    const context = new DrizzleContext(db);
    const mine = new DrizzleIntegrationConnections(
      context,
      { dispatch: async () => {} },
      labelled,
    );
    const authorized = vi.fn<OAuth2LinkingPort['authorized']>(async () => ({
      teamId,
      integration: LINEAR,
      by: UserId.of('user_alice'),
      owner: 'team',
      returnTo: null,
      client: OAuth2ClientId.of('client_2'),
      tokens: OAuthTokens.of({ accessToken: 'again', refreshToken: 'again-r' }),
      agreed: goingTo('https://moved.linear.app'),
    }));
    let settledMeanwhile = 0;
    const finish = new FinishOAuth2ConnectionHandler(
      partial<OAuth2LinkingPort>({ authorized, landingFor: async () => '/' }),
      partial<IntegrationConnectionRepository>({
        of: async (...place) => {
          const read = await mine.of(...place);

          expect(context.transacting).toBe(true);
          settledMeanwhile += (await settledByAnother(teamId)).decided;

          return read;
        },
        save: (each) => mine.save(each),
      }),
      partial<WorkspaceAccessPort>({
        inWorkspaceOfTeam: async () =>
          partial<TeamWorkspaceMembership>({
            workspaceId: WorkspaceId.of('ws_1'),
            isAdmin: true,
          }),
      }),
      partial<DefinedIntegrationsPort>({ ofTeam: async () => [] }),
      partial<IntegrationRuntimePort>({
        integrations: () => [
          Integration.of({
            key: LINEAR,
            apiSpecs: ['mcp'],
            connectsOver: 'oauth2',
          }),
        ],
      }),
      context,
      partial<ClockPort>({ now: () => NOW }),
      silent,
    );

    expect(
      await finish.execute(
        new FinishOAuth2ConnectionCommand('s', 'code', 'n', 'user_alice'),
      ),
    ).toBe('/');

    expect(settledMeanwhile).toBe(1);
    expect(authorized).toHaveBeenCalledOnce();
    const stored = present(
      await connections.of(teamId, LINEAR, ConnectionOwner.team()),
    );
    expect(stored.accessToken.value).toBe('again');
    expect(stored.refreshToken?.value).toBe('again-r');
    expect(stored.agreed?.origins).toEqual(['https://moved.linear.app']);
  });

  it('keeps the rotated refresh token of a server from before that refreshes while this one starts and settles', async () => {
    const teamId = TeamId.of(randomUUID());
    await fromBefore(teamId);
    const settling = vi.fn(async () => settledByAnother(teamId));
    const refresh = new ConnectionRefresh(
      connections,
      partial<DefinedIntegrationsPort>({ ofTeam: async () => [] }),
      partial<IntegrationRuntimePort>({
        refresh: async () => {
          await settling();

          return {
            kind: 'refreshed',
            tokens: OAuthTokens.of({
              accessToken: 'team-2',
              refreshToken: 'team-r-2',
            }),
            tokenUrl: 'https://linear.app/oauth/token',
          };
        },
      }),
      partial<ClockPort>({ now: () => new Date('2026-10-05T10:59:00.000Z') }),
      { for: async () => {} },
      // The version before knows nothing of an agreement.
      partial<AgreedDestinations>({ settled: async (each) => each }),
    );
    const read = present(
      await connections.of(teamId, LINEAR, ConnectionOwner.team()),
    );

    expect(await refresh.ahead(read)).toBe('refreshed');

    expect(await settling.mock.results[0]?.value).toEqual({
      decided: 1,
      left: 0,
    });
    const stored = present(
      await connections.of(teamId, LINEAR, ConnectionOwner.team()),
    );
    expect(stored.accessToken.value).toBe('team-2');
    expect(stored.refreshToken?.value).toBe('team-r-2');
    expect(stored.refreshClaim).toBeNull();
    expect(stored.agreed?.origins).toEqual(['https://api.linear.app']);
  });

  it('decides a connection once where two servers start at the same time, and both say so', async () => {
    const teamId = TeamId.of(randomUUID());
    await fromBefore(teamId);
    const { version } = present(
      await connections.of(teamId, LINEAR, ConnectionOwner.team()),
    );

    const one = await startingAnother(teamId);
    const other = await startingAnother(teamId);

    expect(await Promise.all([one(), other()])).toEqual([
      { decided: 1, left: 0 },
      { decided: 1, left: 0 },
    ]);

    expect(
      await connections.of(teamId, LINEAR, ConnectionOwner.team()),
    ).toMatchObject({ version: version + 1 });
  });

  it('decides a connection whose token cannot be decrypted, and leaves the token alone', async () => {
    const teamId = TeamId.of(randomUUID());
    await connections.save(connection(teamId, ConnectionOwner.team(), 'team'));
    const ofTeam = eq(schema.integrationConnection.teamId, teamId.value);
    await db
      .update(schema.integrationConnection)
      .set({ agreedOrigins: null, accessToken: 'unreadable' })
      .where(ofTeam);

    for (const each of await connections.undecidedOf(teamId, LINEAR)) {
      await connections.agree(each, goingTo('https://api.linear.app'));
    }

    expect(
      await db.select().from(schema.integrationConnection).where(ofTeam),
    ).toMatchObject([
      { agreedOrigins: ['https://api.linear.app'], accessToken: 'unreadable' },
    ]);
  });

  it('names the last change that somebody made, and none that Spotlight made', async () => {
    const audit = new DrizzleConfigurationAudit(new DrizzleContext(db));
    const workspaceId = WorkspaceId.of(randomUUID());
    const changed = {
      resource: 'integration' as const,
      id: 'definition_1',
      key: 'x',
    };
    const last = () =>
      audit.lastChangeBySomebody(workspaceId, 'integration', 'definition_1');
    const spotlight = ConfigurationChange.updated(
      changed,
      ChangeActor.spotlight(workspaceId),
    );

    await audit.record(spotlight);
    expect(await last()).toBeNull();

    await audit.record(
      ConfigurationChange.updated(
        changed,
        ChangeActor.of(actorFor('user_bob'), workspaceId),
      ),
    );
    await audit.record(spotlight);

    expect((await last())?.by).toEqual({ kind: 'person', userId: 'user_bob' });
  });

  it('keeps the team’s and each person’s connection to one integration apart', async () => {
    const teamId = TeamId.of(randomUUID());
    const alice = ConnectionOwner.person(UserId.of('user_alice'));

    await connections.save(connection(teamId, ConnectionOwner.team(), 'team'));
    await connections.save(connection(teamId, alice, 'alice'));

    expect(
      (await connections.of(teamId, LINEAR, ConnectionOwner.team()))
        ?.accessToken.value,
    ).toBe('team');
    expect(
      (await connections.of(teamId, LINEAR, alice))?.accessToken.value,
    ).toBe('alice');
    expect(
      await connections.of(
        teamId,
        LINEAR,
        ConnectionOwner.person(UserId.of('user_bob')),
      ),
    ).toBeNull();
    expect(
      await new DrizzleConnectedIntegrations(new DrizzleContext(db)).ofTeam(
        teamId,
      ),
    ).toEqual([
      {
        integration: 'linear',
        linkedAccount: '@team',
        client: 'client_1',
        agreed: goingTo('https://api.linear.app'),
        refreshFailedAt: null,
      },
    ]);
    expect(
      (
        await new DrizzleIntegrationConnectionRoster(
          new DrizzleContext(db),
        ).ofTeam(teamId)
      ).map((each) => [each.personId.value, each.linkedAccount]),
    ).toEqual([['user_alice', '@alice']]);
  });

  it('cannot decrypt the encrypted token of one person as the token of another', async () => {
    const teamId = TeamId.of(randomUUID());
    const alice = ConnectionOwner.person(UserId.of('user_alice'));
    const bob = ConnectionOwner.person(UserId.of('user_bob'));

    await connections.save(connection(teamId, alice, 'alice'));
    await connections.save(connection(teamId, bob, 'bob'));

    const alices = firstOf(
      await db
        .select()
        .from(schema.integrationConnection)
        .where(
          and(
            eq(schema.integrationConnection.teamId, teamId.value),
            eq(schema.integrationConnection.owner, alice.key),
          ),
        ),
    );
    await db
      .update(schema.integrationConnection)
      .set({ accessToken: alices?.accessToken ?? '' })
      .where(
        and(
          eq(schema.integrationConnection.teamId, teamId.value),
          eq(schema.integrationConnection.owner, bob.key),
        ),
      );

    await expect(connections.of(teamId, LINEAR, bob)).rejects.toThrow(
      /decrypted as/,
    );
  });

  it('lets one caller claim a refresh, and rejects a second claim made from the same reading', async () => {
    const teamId = TeamId.of(randomUUID());
    const alice = ConnectionOwner.person(UserId.of('user_alice'));
    await connections.save(connection(teamId, alice, 'alice'));

    const one = await connections.of(teamId, LINEAR, alice);
    const other = await connections.of(teamId, LINEAR, alice);

    await connections.save(present(one?.claimRefresh(NOW)));
    await expect(
      connections.save(present(other?.claimRefresh(NOW))),
    ).rejects.toBeInstanceOf(IntegrationConnectionVersionConflictError);

    const claimed = await connections.of(teamId, LINEAR, alice);
    expect(claimed?.isClaimedAt(NOW)).toBe(true);
    expect(claimed?.refreshClaim?.until).toEqual(
      new Date(NOW.getTime() + 30_000),
    );

    await connections.save(
      present(
        claimed?.refreshedWith(
          OAuthTokens.of({ accessToken: 'alice-2', refreshToken: 'alice-r-2' }),
          'https://linear.app/oauth/token',
        ),
      ),
    );

    const refreshed = await connections.of(teamId, LINEAR, alice);
    expect(refreshed?.accessToken.value).toBe('alice-2');
    expect(refreshed?.refreshToken?.value).toBe('alice-r-2');
    expect(refreshed?.refreshClaim).toBeNull();
    expect(refreshed?.hasToken(AccessToken.of('alice'))).toBe(false);
  });

  it('neither writes over nor removes a connection that was made in the place of the one that was read', async () => {
    const teamId = TeamId.of(randomUUID());
    const alice = ConnectionOwner.person(UserId.of('user_alice'));
    await connections.save(connection(teamId, alice, 'alice'));
    const read = present(await connections.of(teamId, LINEAR, alice));

    await connections.remove(read);
    await connections.save(
      connection(
        teamId,
        alice,
        'alice-again',
        undefined,
        // A millisecond is enough to tell them apart.
        new Date('2026-09-01T00:00:00.001Z'),
      ),
    );
    const again = present(await connections.of(teamId, LINEAR, alice));
    expect(again.version).toBe(read.version);

    await expect(
      connections.save(read.claimRefresh(NOW)),
    ).rejects.toBeInstanceOf(IntegrationConnectionVersionConflictError);
    await expect(connections.remove(read)).rejects.toBeInstanceOf(
      IntegrationConnectionVersionConflictError,
    );
    expect(
      (await connections.of(teamId, LINEAR, alice))?.accessToken.value,
    ).toBe('alice-again');

    await connections.save(again.claimRefresh(NOW));
    await connections.remove(
      present(await connections.of(teamId, LINEAR, alice)),
    );
    expect(await connections.of(teamId, LINEAR, alice)).toBeNull();
  });

  it('reconnects a person’s connection in place, and deletes it when they disconnect', async () => {
    const teamId = TeamId.of(randomUUID());
    const alice = ConnectionOwner.person(UserId.of('user_alice'));
    const reconnectedAt = new Date('2026-09-02T00:00:00.000Z');

    await connections.save(connection(teamId, alice, 'alice'));
    await expect(
      connections.save(connection(teamId, alice, 'alice-twice')),
    ).rejects.toBeInstanceOf(IntegrationConnectionVersionConflictError);

    const first = present(await connections.of(teamId, LINEAR, alice));
    await connections.save(
      first.reconnectedWith(
        OAuthTokens.of({ accessToken: 'alice-again' }),
        OAuth2ClientId.of('client_1'),
        goingTo('https://api.linear.app'),
        reconnectedAt,
      ),
    );

    const again = present(await connections.of(teamId, LINEAR, alice));
    expect(again.accessToken.value).toBe('alice-again');
    expect(again.connectedAt).toEqual(reconnectedAt);
    expect(again.version).toBe(first.version + 1);

    await expect(connections.remove(first)).rejects.toBeInstanceOf(
      IntegrationConnectionVersionConflictError,
    );
    await connections.remove(again);
    expect(await connections.of(teamId, LINEAR, alice)).toBeNull();
  });
});

const registered = (
  teamId: TeamId,
  clientId: string,
  workspaceId = WorkspaceId.of('ws_1'),
) =>
  OAuth2ClientRegistration.register({
    workspaceId,
    teamId,
    integration: LINEAR,
    registrationEndpoint: OAuth2Endpoint.of(
      'https://linear.app/oauth/register',
    ),
    redirectUri: OAuth2Endpoint.of(
      'https://app.example/api/integrations/oauth/callback',
    ),
    server: null,
    clientId: OAuth2ClientId.of(clientId),
    clientSecret: AccessToken.of(`${clientId}-secret`),
    secretExpiresAt: null,
    registeredAt: new Date('2026-09-01T00:00:00.000Z'),
  });

describe('OAuth client registrations', () => {
  it('stores the first registration, encrypted, and rejects a second made at the same time', async () => {
    const teamId = TeamId.of(randomUUID());

    await registrations.save(registered(teamId, 'client-1'));
    await expect(
      registrations.save(registered(teamId, 'client-2')),
    ).rejects.toBeInstanceOf(OAuth2ClientRegistrationVersionConflictError);

    const stored = await registrations.of(teamId, LINEAR);
    expect(stored?.clientId.value).toBe('client-1');
    expect(stored?.clientSecret?.value).toBe('client-1-secret');

    await registrations.save(
      present(stored).replaceWith(registered(teamId, 'client-3')),
    );
    expect((await registrations.of(teamId, LINEAR))?.clientId.value).toBe(
      'client-3',
    );
  });
});

describe('connections of a workspace whose data key is gone', () => {
  const GONE = WorkspaceId.of('ws_gone');
  const KEPT = WorkspaceId.of('ws_kept');
  const ALICE = UserId.of('user_alice');

  const stored = async () => {
    const context = new DrizzleContext(db);
    const keys = new WorkspaceKeys(
      context,
      new LocalKeyManagement(Buffer.alloc(32, 1).toString('base64')),
    );
    const encryption = new WorkspaceCredentialEncryption(keys);
    const events = { dispatch: async () => {} };
    const kept = {
      connections: new DrizzleIntegrationConnections(
        context,
        events,
        encryption,
      ),
      registrations: new DrizzleOAuth2ClientRegistrations(context, encryption),
    };
    const gone = TeamId.of(randomUUID());
    const other = TeamId.of(randomUUID());

    // The unreadable one is stored first.
    for (const [teamId, workspaceId] of [
      [gone, GONE],
      [other, KEPT],
    ] as const) {
      for (const owner of [
        ConnectionOwner.team(),
        ConnectionOwner.person(ALICE),
      ]) {
        await kept.connections.save(
          connection(teamId, owner, 'token', workspaceId),
        );
      }
      await kept.registrations.save(
        registered(teamId, 'client-1', workspaceId),
      );
    }
    await keys.deleteDataKey(GONE);

    const left = async (table: 'connection' | 'registration') => {
      const from =
        table === 'connection'
          ? schema.integrationConnection
          : schema.oauth2ClientRegistration;
      const rows = await db
        .select({ teamId: from.teamId })
        .from(from)
        .where(inArray(from.teamId, [gone.value, other.value]));

      return rows.map((each) =>
        each.teamId === gone.value ? 'gone' : 'other',
      );
    };

    return { ...kept, gone, other, left };
  };

  it('are removed with their team, as are its client registrations', async () => {
    const { gone, left, ...kept } = await stored();
    const deleting = new DeleteTeamIntegrations(
      partial<IntegrationDefinitionRepository>({}),
      partial<HookDefinitionRepository>({}),
      kept.connections,
      kept.registrations,
      partial<InferredOutputSchemaRepository>({}),
      partial<PersonToolPolicyRepository>({}),
    );

    await deleting.disconnectConnections(gone);
    await deleting.removeClientRegistrations(gone);

    expect(await left('connection')).toEqual(['other', 'other']);
    expect(await left('registration')).toEqual(['other']);
  });

  it('are removed with a member who loses access, and nobody else’s', async () => {
    const { left, ...kept } = await stored();

    await new MemberConnections(
      kept.connections,
      partial<LoggerPort>({ warn: () => {} }),
    ).disconnect(GONE, ALICE);

    expect((await left('connection')).sort()).toEqual([
      'gone',
      'other',
      'other',
    ]);
  });

  it('do not keep the connections of others from being refreshed', async () => {
    const { other, ...kept } = await stored();
    const refreshed: string[] = [];
    const { apart, reported } = entriesApart(() => NOW);

    await new RefreshConnections(
      kept.connections,
      partial<ConnectionRefresh>({
        ahead: async (each) => {
          refreshed.push(each.teamId.value);
          return 'refreshed';
        },
      }),
      {
        now: () => new Date('2026-10-05T10:58:00.000Z'),
        sleep: async () => {},
      },
      partial<LoggerPort>({ warn: () => {}, info: () => {} }),
      apart,
    ).refresh();

    expect(refreshed.filter((each) => each === other.value)).toHaveLength(2);
    expect(reported.length).toBeGreaterThan(0);
  });
});

describe('tasks waiting on a connection', () => {
  it('are found by the team, person and integration requested, until the ask is met', async () => {
    const { list, owner, teamId } = await createTeam(
      db,
      tasks,
      `connections-${randomUUID()}`,
    );
    const runId = RunId.of(randomUUID());
    const newNote = {
      line: null,
      body: TaskNoteBody.of('Set up.'),
      at: NOW,
      voice: Voice.station(),
    };

    await tasks.save(list.closeConversation(newNote));
    const closed = present(await tasks.find(list.id));
    await tasks.save(
      Task.rehydrate({ ...closed, currentRunId: runId }).askToConnect(
        runId,
        { ...newNote, body: TaskNoteBody.of('Connect Linear.') },
        ConnectionAsk.of({
          teamId,
          integration: IntegrationName.of('linear'),
          providedBy: 'Linear',
          personId: owner,
          newHost: 'files.example.com',
        }),
      ).task,
    );

    const waiting = await tasks.awaitingConnection(
      teamId,
      owner,
      IntegrationName.of('linear'),
    );
    expect(waiting.map((each) => each.id.value)).toEqual([list.id.value]);
    expect(
      await tasks.awaitingConnection(
        teamId,
        owner,
        IntegrationName.of('notion'),
      ),
    ).toEqual([]);
    expect(
      await tasks.awaitingConnection(
        TeamId.of(randomUUID()),
        owner,
        IntegrationName.of('linear'),
      ),
    ).toEqual([]);

    const answered = waiting[0]?.connectionMade(
      teamId,
      IntegrationName.of('linear'),
      owner,
      { line: null, at: NOW },
    );
    await tasks.save(present(answered));

    expect(
      await tasks.awaitingConnection(
        teamId,
        owner,
        IntegrationName.of('linear'),
      ),
    ).toEqual([]);
    const read = present(await tasks.find(list.id));
    expect(read.notes.find((each) => each.connectionAsk)?.form).toBe(
      'connection',
    );
    expect(
      read.notes.find((each) => each.connectionAsk)?.connectionAsk,
    ).toMatchObject({ met: true, newHost: 'files.example.com' });
  });
});
