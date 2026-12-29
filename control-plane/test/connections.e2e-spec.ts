import { randomUUID } from 'node:crypto';

import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import {
  INTEGRATION_CONNECTIONS,
  type IntegrationConnectionRepository,
} from '@integrations/domain/repositories/integration-connection.repository';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { OAuth2State } from '@integrations/infrastructure/integrations/oauth2-state';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import type { INestApplication } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import type { Env } from '@platform/config/env.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  INTEGRATION_TOOL_CALLS,
  type IntegrationToolCallsPort,
} from '@work/application/ports/integration-tool-calls.port';
import { eq, inArray } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { type Answer, openApp, served, TEST_USER_HEADER } from './support/app';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const LINEAR = {
  integration: 'linear',
  name: 'Linear',
  connection: {
    actsAs: 'requester',
    oauth2: {
      authorize: 'https://linear.app/oauth/authorize',
      token: 'https://api.linear.app/oauth/token',
    },
  },
  actions: {
    comment: {
      request: {
        method: 'POST',
        url: 'https://api.linear.app/graphql',
        auth: { oauth2: { connection: true } },
        // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
        body: { body: '${{ inputs.body }}' },
      },
    },
  },
  tools: {
    comment: {
      action: 'comment',
      description: 'Comment on the Linear issue as whoever started the task',
      inputs: { body: { required: true } },
    },
  },
};

const TRACKER = {
  integration: 'tracker',
  name: 'Tracker',
  connection: {
    oauth2: {
      authorize: 'https://tracker.example/oauth/authorize',
      token: 'https://tracker.example/oauth/token',
      client: { id: 'own-client', secret: 'secret.TRACKER_CLIENT_SECRET' },
    },
  },
  actions: {
    ping: {
      request: {
        method: 'GET',
        url: 'https://tracker.example/api/ping',
        auth: { oauth2: { connection: true } },
      },
    },
  },
};

interface Offer {
  readonly servers: readonly {
    readonly origin: string;
    readonly added: boolean;
  }[];
  readonly tokenUrl: string;
  readonly changedBy: string | null;
}

interface Connections {
  readonly mine: readonly { readonly tools: unknown }[];
  readonly people:
    | readonly { readonly name: string; readonly linkedAccount: string }[]
    | null;
}

describe('each person’s own connections (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let seat: Awaited<ReturnType<typeof seatTeam>>;

  const as = (viewer: string) => ({
    get: (path: string) => served(app).get(path).set(TEST_USER_HEADER, viewer),
    post: (path: string, body: object) =>
      served(app)
        .post(path)
        .set(TEST_USER_HEADER, viewer)
        .set('Idempotency-Key', randomUUID())
        .send(body),
    delete: (path: string) =>
      served(app).delete(path).set(TEST_USER_HEADER, viewer),
    put: (path: string, body: object) =>
      served(app).put(path).set(TEST_USER_HEADER, viewer).send(body),
  });

  const resolving = (requester: string) =>
    app.get<IntegrationToolCallsPort>(INTEGRATION_TOOL_CALLS).resolve(
      'linear.comment',
      {
        taskId: 'task_1',
        workspaceId,
        teamId: workspaceId,
        title: 'Drain the queue',
        pullRequests: [],
        line: 'delivery',
        station: 'Implementation',
        stationKey: 'implementation',
        marks: {},
        waiting: null,
      },
      { runId: 'run_1', attempt: 1 },
      requester,
    );

  const offered = async (viewer: string, integration: string, actsAs: string) =>
    (await as(viewer).get(
      `/api/teams/${workspaceId}/integrations/${integration}/connect?actsAs=${actsAs}`,
    )) as Answer<Offer>;

  // Reads where the access goes, as the page does, and agrees to it.
  const beginning = async (
    viewer: string,
    integration: string,
    body: { readonly actsAs: string; readonly returnTo?: string },
  ) => {
    const { body: offer } = await offered(viewer, integration, body.actsAs);

    return as(viewer).post(
      `/api/teams/${workspaceId}/integrations/${integration}/connect`,
      {
        ...body,
        agreed: {
          servers: offer.servers.map((each) => each.origin),
          tokenUrl: offer.tokenUrl,
        },
      },
    );
  };

  const connect = (personId: string, linkedAccount: string) =>
    app.get<IntegrationConnectionRepository>(INTEGRATION_CONNECTIONS).save(
      IntegrationConnection.connectFrom({
        workspaceId: WorkspaceId.of(workspaceId),
        teamId: TeamId.of(workspaceId),
        integration: IntegrationKey.of('linear'),
        owner: ConnectionOwner.person(UserId.of(personId)),
        client: OAuth2ClientId.of('client_1'),
        tokens: OAuthTokens.of({
          accessToken: `lin-${personId}`,
          linkedAccount,
        }),
        agreed: goingTo('https://api.linear.app').refreshingAt(
          LINEAR.connection.oauth2.token,
        ),
        at: new Date('2026-09-01T00:00:00.000Z'),
      }),
    );

  beforeAll(async () => {
    vi.stubEnv(
      'OAUTH_CLIENTS',
      JSON.stringify({
        linear: {
          id: 'c-1',
          secret: 's-1',
          authorize: LINEAR.connection.oauth2.authorize,
          token: LINEAR.connection.oauth2.token,
        },
        tracker: { id: 'c-2', secret: 's-2' },
      }),
    );
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    workspaceId = `connections-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, workspaceId);

    await as(seat.owner)
      .post(`/api/v1/resources/teams/${workspaceId}/integrations`, LINEAR)
      .expect(201);
  });

  afterEach(async () => {
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${seat.owner}`]));
    await db
      .delete(schema.integrationDefinition)
      .where(eq(schema.integrationDefinition.teamId, workspaceId));
    await db
      .delete(schema.integrationConnection)
      .where(eq(schema.integrationConnection.teamId, workspaceId));
    await db
      .delete(schema.personToolPolicy)
      .where(eq(schema.personToolPolicy.teamId, workspaceId));
    await db
      .delete(schema.secret)
      .where(eq(schema.secret.workspaceId, workspaceId));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await seat.unseat();
  });

  it('lets a member who is no admin begin connecting their own account, returning to where they started', async () => {
    const started = (await beginning(seat.member, 'linear', {
      actsAs: 'requester',
      returnTo: `/w/${workspaceId}/inbox/task_1`,
    })) as Answer<{ readonly url: string }>;

    expect(started.status).toBe(201);
    const url = new URL(started.body.url);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');

    const state = new OAuth2State(app.get<Env>(ENV).BETTER_AUTH_SECRET).open(
      url.searchParams.get('state') ?? '',
    );
    expect(state).toMatchObject({
      owner: 'person',
      by: seat.member,
      returnTo: `/w/${workspaceId}/inbox/task_1`,
    });
  });

  it('says where the access goes, marks what the connection was not made for, and begins only with that list', async () => {
    await connect(seat.member, '@bea');
    const changed = {
      ...LINEAR,
      connection: {
        ...LINEAR.connection,
        oauth2: { ...LINEAR.connection.oauth2, hosts: ['files.example.com'] },
      },
    };
    const before = await offered(seat.member, 'linear', 'requester');
    await db
      .delete(schema.integrationDefinition)
      .where(eq(schema.integrationDefinition.teamId, workspaceId));
    await as(seat.owner)
      .post(`/api/v1/resources/teams/${workspaceId}/integrations`, changed)
      .expect(201);

    const after = await offered(seat.member, 'linear', 'requester');

    expect(before.status).toBe(200);
    expect(before.body.changedBy).toEqual(expect.any(String));
    expect(before.body.servers.map((each) => each.added)).toEqual([false]);
    expect(after.body.servers).toContainEqual({
      origin: 'https://files.example.com',
      added: true,
    });

    const agreeingTo = (agreed?: object) =>
      as(seat.member).post(
        `/api/teams/${workspaceId}/integrations/linear/connect`,
        { actsAs: 'requester', agreed },
      );
    const old = {
      servers: before.body.servers.map((each) => each.origin),
      tokenUrl: before.body.tokenUrl,
    };

    expect((await agreeingTo(old)).status).toBe(409);
    expect((await agreeingTo()).status).toBe(409);

    const mine = (await as(seat.member).get(
      `/api/teams/${workspaceId}/connections`,
    )) as Answer<{
      readonly mine: readonly { readonly newHosts: readonly string[] }[];
    }>;

    expect(mine.body.mine[0]?.newHosts).toEqual(['files.example.com']);
  });

  it.each([
    ['token', 'https://elsewhere.example/oauth/token'],
    ['authorize', 'https://elsewhere.example/oauth/authorize'],
  ])(
    'does not use the deployment’s OAuth2 client for a definition of the same name with another %s address',
    async (part, address) => {
      await db
        .delete(schema.integrationDefinition)
        .where(eq(schema.integrationDefinition.teamId, workspaceId));
      await as(seat.owner)
        .post(`/api/v1/resources/teams/${workspaceId}/integrations`, {
          ...LINEAR,
          connection: {
            ...LINEAR.connection,
            oauth2: { ...LINEAR.connection.oauth2, [part]: address },
          },
        })
        .expect(201);

      const started = (await beginning(seat.member, 'linear', {
        actsAs: 'requester',
      })) as Answer<{ readonly message: string }>;

      expect(started.status).toBe(422);
      expect(started.body.message).toBe(
        'The OAuth2 client for integration linear is for another authorize or token address.',
      );
    },
  );

  it('does not use an OAuth2 client of the deployment that names no addresses', async () => {
    const { client: _own, ...oauth2 } = TRACKER.connection.oauth2;
    await as(seat.owner)
      .post(`/api/v1/resources/teams/${workspaceId}/integrations`, {
        ...TRACKER,
        connection: { oauth2 },
      })
      .expect(201);

    const started = (await beginning(seat.owner, 'tracker', {
      actsAs: 'team',
    })) as Answer<{ readonly message: string }>;

    expect(started.status).toBe(422);
    expect(started.body.message).toBe(
      'The OAuth2 client for integration tracker has no authorize and token address.',
    );
  });

  it('sends the team’s own OAuth2 client, not the deployment’s, where the definition names one', async () => {
    await as(seat.owner)
      .post(`/api/v1/resources/workspaces/${workspaceId}/secrets`, {
        name: 'TRACKER_CLIENT_SECRET',
        bindings: [{ host: 'tracker.example' }],
        valueWo: 'own-secret',
        valueWoVersion: 1,
      })
      .expect(201);
    await as(seat.owner)
      .post(`/api/v1/resources/teams/${workspaceId}/integrations`, TRACKER)
      .expect(201);

    const started = (await beginning(seat.owner, 'tracker', {
      actsAs: 'team',
    })) as Answer<{ readonly url: string }>;

    expect(started.status).toBe(201);
    expect(new URL(started.body.url).searchParams.get('client_id')).toBe(
      'own-client',
    );
  });

  it('says which secret is missing where the team’s own client names one that is not there', async () => {
    await as(seat.owner)
      .post(`/api/v1/resources/teams/${workspaceId}/integrations`, TRACKER)
      .expect(201);

    const started = (await beginning(seat.owner, 'tracker', {
      actsAs: 'team',
    })) as Answer<{ readonly message: string }>;

    expect(started.status).toBe(409);
    expect(started.body.message).toBe(
      'Secret TRACKER_CLIENT_SECRET not found. Create it first.',
    );
  });

  it('never sends the team’s own client secret to a token endpoint it is not bound to', async () => {
    await as(seat.owner)
      .post(`/api/v1/resources/workspaces/${workspaceId}/secrets`, {
        name: 'TRACKER_CLIENT_SECRET',
        bindings: [{ host: 'api.github.com' }],
        valueWo: 'own-secret',
        valueWoVersion: 1,
      })
      .expect(201);
    await as(seat.owner)
      .post(`/api/v1/resources/teams/${workspaceId}/integrations`, TRACKER)
      .expect(201);

    const started = (await beginning(seat.owner, 'tracker', {
      actsAs: 'team',
    })) as Answer<{ readonly message: string }>;

    expect(started.status).toBe(403);
    expect(started.body.message).toBe(
      'Secret TRACKER_CLIENT_SECRET is not bound to https://tracker.example.',
    );
  });

  it('never sends the team’s own client secret to another port of the host of the token endpoint', async () => {
    await as(seat.owner)
      .post(`/api/v1/resources/workspaces/${workspaceId}/secrets`, {
        name: 'TRACKER_CLIENT_SECRET',
        bindings: [{ host: 'tracker.example' }],
        valueWo: 'own-secret',
        valueWoVersion: 1,
      })
      .expect(201);
    await as(seat.owner)
      .post(`/api/v1/resources/teams/${workspaceId}/integrations`, {
        ...TRACKER,
        connection: {
          oauth2: {
            ...TRACKER.connection.oauth2,
            token: 'https://tracker.example:8443/oauth/token',
          },
        },
      })
      .expect(201);

    const started = (await beginning(seat.owner, 'tracker', {
      actsAs: 'team',
    })) as Answer<{ readonly message: string }>;

    expect(started.status).toBe(403);
    expect(started.body.message).toBe(
      'Secret TRACKER_CLIENT_SECRET is bound to tracker.example, but only on port 443. Spotlight did not send it to port 8443. Serve the address on port 443, and remove the port from the URL.',
    );
  });

  it('asks to connect the team again once the definition names another OAuth client', async () => {
    await as(seat.owner)
      .post(`/api/v1/resources/teams/${workspaceId}/integrations`, TRACKER)
      .expect(201);
    const madeThrough = (client: string) =>
      app.get<IntegrationConnectionRepository>(INTEGRATION_CONNECTIONS).save(
        IntegrationConnection.connectFrom({
          workspaceId: WorkspaceId.of(workspaceId),
          teamId: TeamId.of(workspaceId),
          integration: IntegrationKey.of('tracker'),
          owner: ConnectionOwner.team(),
          client: OAuth2ClientId.of(client),
          tokens: OAuthTokens.of({ accessToken: 'trk-team' }),
          agreed: goingTo('https://tracker.example').refreshingAt(
            TRACKER.connection.oauth2.token,
          ),
          at: new Date('2026-09-01T00:00:00.000Z'),
        }),
      );
    const tracker = async () =>
      (
        (await as(seat.owner).get(
          `/api/teams/${workspaceId}/configuration`,
        )) as Answer<{
          integrations: readonly {
            integration: string;
            connectionStatus: string;
            connectionProblem: string | null;
          }[];
        }>
      ).body.integrations.find((each) => each.integration === 'tracker');

    await madeThrough('old-client');

    expect(await tracker()).toMatchObject({
      connectionStatus: 'disconnected',
      connectionProblem: 'other-client',
    });

    await db
      .delete(schema.integrationConnection)
      .where(eq(schema.integrationConnection.teamId, workspaceId));
    await madeThrough('own-client');

    expect(await tracker()).toMatchObject({
      connectionStatus: 'connected',
      connectionProblem: null,
    });
  });

  it('keeps a member who is no admin from connecting the team', async () => {
    const started = (await as(seat.member).post(
      `/api/teams/${workspaceId}/integrations/linear/connect`,
      {},
    )) as Answer<{ readonly message: string }>;

    expect(started.status).toBe(403);
    expect(started.body.message).toBe(
      'Only a workspace owner or admin can connect a team account.',
    );
  });

  it('shows a member their own connections, and an admin who has connected what', async () => {
    await connect(seat.member, '@bea');
    await connect(seat.owner, '@ada');

    const theirs = (await as(seat.member).get(
      `/api/teams/${workspaceId}/connections`,
    )) as Answer<Connections>;
    const roster = (await as(seat.owner).get(
      `/api/teams/${workspaceId}/connections`,
    )) as Answer<Connections>;

    expect(theirs.status).toBe(200);
    expect(theirs.body.mine).toEqual([
      expect.objectContaining({ integration: 'linear', linkedAccount: '@bea' }),
    ]);
    expect(theirs.body.people).toBeNull();
    expect(
      roster.body.people?.map((each) => [each.name, each.linkedAccount]),
    ).toEqual(
      expect.arrayContaining([
        ['Ada', '@ada'],
        ['Bea', '@bea'],
      ]),
    );
    expect(JSON.stringify(roster.body)).not.toContain('lin-');
  });

  it('lets a person disconnect only their own connection', async () => {
    await connect(seat.member, '@bea');
    await connect(seat.owner, '@ada');

    const gone = await as(seat.member).delete(
      `/api/teams/${workspaceId}/integrations/linear/connections/mine`,
    );
    const roster = (await as(seat.owner).get(
      `/api/teams/${workspaceId}/connections`,
    )) as Answer<Connections>;

    expect(gone.status).toBe(204);
    expect(roster.body.people?.map((each) => each.linkedAccount)).toEqual([
      '@ada',
    ]);
  });

  it('lets a person set a rule for calls made with their own connection, and carries it to the tool', async () => {
    await connect(seat.member, '@bea');
    await connect(seat.owner, '@ada');
    const rule = `/api/teams/${workspaceId}/integrations/linear/connections/mine/tools/linear.comment`;

    expect(
      (await as(seat.member).put(rule, { rule: 'needs-approval' })).status,
    ).toBe(204);

    const theirs = (await as(seat.member).get(
      `/api/teams/${workspaceId}/connections`,
    )) as Answer<Connections>;
    const mine = (await as(seat.owner).get(
      `/api/teams/${workspaceId}/connections`,
    )) as Answer<Connections>;
    expect(theirs.body.mine[0].tools).toEqual([
      { tool: 'linear.comment', rule: 'needs-approval' },
    ]);
    expect(mine.body.mine[0].tools).toEqual([
      { tool: 'linear.comment', rule: 'allowed' },
    ]);

    expect((await resolving(seat.member))?.personRule).toEqual({
      rule: 'needs-approval',
      personId: seat.member,
      personName: 'Bea',
    });
    expect((await resolving(seat.owner))?.personRule).toBeNull();
  });

  it('rejects a rule that is not one, and a tool the integration does not offer', async () => {
    await connect(seat.member, '@bea');
    const mine = `/api/teams/${workspaceId}/integrations/linear/connections/mine/tools`;

    expect(
      (
        await as(seat.member).put(`${mine}/linear.comment`, {
          rule: 'sometimes',
        })
      ).status,
    ).toBe(422);
    expect(
      (await as(seat.member).put(`${mine}/linear.archive`, { rule: 'blocked' }))
        .status,
    ).toBe(404);
    expect(
      (
        await as(randomUUID()).put(`${mine}/linear.comment`, {
          rule: 'blocked',
        })
      ).status,
    ).toBe(404);
  });

  it('shows nothing to someone off the team', async () => {
    expect(
      (await as(randomUUID()).get(`/api/teams/${workspaceId}/connections`))
        .status,
    ).toBe(404);
  });
});
