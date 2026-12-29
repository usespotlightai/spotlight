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
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import type { INestApplication } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import type { Env } from '@platform/config/env.schema';
import { DEPLOYMENT_HOSTS } from '@platform/outbound/deployment-hosts';
import { OutboundGuard } from '@platform/outbound/outbound-guard';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  RUN_GRANTS,
  type RunGrantsPort,
} from '@secrets/application/ports/run-grants.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import type { HostAllowList } from '@shared-kernel/domain/value-objects/host-allow-list.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { IntegrationTaskViewDto } from '@work/application/dto/integration-task-view.dto';
import {
  INTEGRATION_TOOL_CALLS,
  type IntegrationToolCallsPort,
} from '@work/application/ports/integration-tool-calls.port';
import {
  TEAM_INTEGRATIONS,
  type TeamIntegrationsPort,
} from '@work/application/ports/team-integrations.port';
import { and, eq, inArray } from 'drizzle-orm';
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

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { eventually } from './support/eventually';
import { overriding } from './support/overriding';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const VALUE = 'lin_api_injected_4d2e';

const LINEAR = {
  integration: 'linear',
  actions: {
    comment: {
      request: {
        method: 'POST',
        url: 'https://api.linear.app/graphql',
        auth: { secrets: ['secret.LINEAR_API_KEY'] },
        // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
        body: { body: '${{ inputs.body }}' },
        // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
        capture: { url: '${{ response.url }}' },
      },
    },
  },
  tools: {
    comment: {
      action: 'comment',
      description: 'Comment on the Linear issue',
      inputs: { body: { required: true } },
      // oxlint-disable-next-line no-template-curly-in-string -- the file's own expression syntax
      output: '${{ capture.url }}',
    },
  },
};

const secretBoundTo = (host: string) => ({
  name: 'LINEAR_API_KEY',
  bindings: [{ host, prefix: 'Bearer ' }],
  valueWo: VALUE,
  valueWoVersion: 1,
});

describe('a secret injected into a tool call that the control plane makes (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let seat: Awaited<ReturnType<typeof seatTeam>>;

  const fetch = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify({ url: 'https://linear.app/c/1' }), {
        status: 200,
      }),
  );

  const post = (path: string, body: object) =>
    served(app)
      .post(path)
      .set(TEST_USER_HEADER, seat.owner)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const task = (): IntegrationTaskViewDto => ({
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
  });

  const comment = async (
    runId = 'run_1',
    attempt = 1,
    tool = 'linear.comment',
  ) => {
    const resolved = present(
      await app
        .get<IntegrationToolCallsPort>(INTEGRATION_TOOL_CALLS)
        .resolve(tool, task(), { runId, attempt }, null),
    );

    return resolved.call({ body: 'Fixed in the queue worker.' });
  };

  const hostOf = (url: string | URL | Request): string =>
    new URL(url instanceof Request ? url.url : String(url)).hostname;

  beforeAll(async () => {
    vi.stubEnv(
      'SPOTLIGHT_OUTBOUND_ALLOWED_HOSTS',
      // oxlint-disable-next-line node/no-process-env -- extends the allow list the e2e environment sets
      [process.env.SPOTLIGHT_OUTBOUND_ALLOWED_HOSTS, 'api.linear.app']
        .filter(Boolean)
        .join(','),
    );
    app = await openApp((module) =>
      module.overrideProvider(OutboundGuard).useFactory({
        inject: [DEPLOYMENT_HOSTS, ENV],
        factory: (hosts: HostAllowList, env: Env) => {
          const guard = new OutboundGuard(
            hosts,
            env.SPOTLIGHT_OUTBOUND_ALLOW_LOOPBACK,
          );

          return overriding(guard, {
            fetch: (url: string | URL | Request, init?: RequestInit) =>
              hostOf(url) === 'api.linear.app'
                ? fetch(url, init)
                : guard.fetch(url, init),
          });
        },
      }),
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    workspaceId = `injection-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, workspaceId);
    fetch.mockClear();

    await post(
      `/api/v1/resources/teams/${workspaceId}/integrations`,
      LINEAR,
    ).expect(201);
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
      .delete(schema.inferredOutputSchema)
      .where(eq(schema.inferredOutputSchema.teamId, workspaceId));
    await db
      .delete(schema.secret)
      .where(eq(schema.secret.workspaceId, workspaceId));
    await db
      .delete(schema.runGrants)
      .where(eq(schema.runGrants.workspaceId, workspaceId));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await db
      .delete(schema.secretDataKey)
      .where(eq(schema.secretDataKey.workspaceId, workspaceId));
    await seat.unseat();
  });

  it('injects the secret that is bound to the host, and reaches the host', async () => {
    await post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      secretBoundTo('api.linear.app'),
    );

    await expect(comment()).resolves.toEqual({
      outcome: 'answered',
      output: 'https://linear.app/c/1',
    });

    const [url, init] = fetch.mock.calls[0];
    const authorization: unknown = Reflect.get(
      init?.headers ?? {},
      'authorization',
    );
    expect(url).toBe('https://api.linear.app/graphql');
    expect(authorization).toBe(`Bearer ${VALUE}`);
    expect(init?.redirect).toBe('manual');
  });

  it('reaches the host with a secret bound to a query parameter, and keeps it out of the answer', async () => {
    await post(`/api/v1/resources/workspaces/${workspaceId}/secrets`, {
      ...secretBoundTo('api.linear.app'),
      bindings: [{ host: 'api.linear.app', location: 'query', name: 'key' }],
    });
    fetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ url: `https://linear.app/c/1?key=${VALUE}` }),
        { status: 200 },
      ),
    );

    await expect(comment()).resolves.toEqual({
      outcome: 'answered',
      output: 'https://linear.app/c/1?key=[secret]',
    });

    const [url, init] = fetch.mock.calls[0];

    if (typeof url !== 'string') {
      throw new Error('expected the tool to fetch a string url');
    }

    expect(new URL(url).searchParams.get('key')).toBe(VALUE);
    expect(Reflect.get(init?.headers ?? {}, 'authorization')).toBeUndefined();
  });

  it('infers an output schema from what the tool answered, without its values, for the next run’s manifest', async () => {
    await post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      secretBoundTo('api.linear.app'),
    );

    await comment();

    const stored = firstOf(
      await eventually(() =>
        db
          .select()
          .from(schema.inferredOutputSchema)
          .where(eq(schema.inferredOutputSchema.teamId, workspaceId))
          .then((rows) => (rows.length > 0 ? rows : null)),
      ),
    );
    expect(stored?.tool).toBe('linear.comment');
    expect(JSON.stringify(stored?.shape)).not.toContain('linear.app');

    const provided = firstOf(
      await app
        .get<TeamIntegrationsPort>(TEAM_INTEGRATIONS)
        .provided(TeamId.of(workspaceId), ['linear.comment']),
    );
    expect(provided?.inferredOutput).toEqual({ type: 'string' });
  });

  it('grants the run the secret for its host alone', async () => {
    await post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      secretBoundTo('api.linear.app'),
    );

    await comment('run_7');

    expect(
      (
        await db
          .select({
            runId: schema.secretGrant.runId,
            host: schema.secretGrant.host,
          })
          .from(schema.secretGrant)
          .innerJoin(
            schema.runGrants,
            eq(schema.runGrants.runId, schema.secretGrant.runId),
          )
          .where(eq(schema.runGrants.workspaceId, workspaceId))
      ).map((each) => [each.runId, each.host]),
    ).toEqual([['run_7', 'api.linear.app']]);
  });

  it('grants each attempt of a run afresh, and nothing more to an attempt the run moved past', async () => {
    await post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      secretBoundTo('api.linear.app'),
    );

    await expect(comment('run_8', 1)).resolves.toEqual({
      outcome: 'answered',
      output: 'https://linear.app/c/1',
    });
    await expect(comment('run_8', 2)).resolves.toEqual({
      outcome: 'answered',
      output: 'https://linear.app/c/1',
    });
    await expect(comment('run_8', 1)).rejects.toThrow(/for attempt 1 is over/);
    expect(fetch).toHaveBeenCalledTimes(2);

    const stored = firstOf(
      await db
        .select({ attempt: schema.runGrants.attempt })
        .from(schema.runGrants)
        .where(eq(schema.runGrants.runId, 'run_8')),
    );

    expect(stored?.attempt).toBe(2);
  });

  it('sends nothing for an attempt once its lost lease is received, and grants the next attempt afresh', async () => {
    const grants = app.get<RunGrantsPort>(RUN_GRANTS);

    await post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      secretBoundTo('api.linear.app'),
    );

    await expect(comment('run_9', 1)).resolves.toEqual({
      outcome: 'answered',
      output: 'https://linear.app/c/1',
    });
    await grants.leaseLost({ workspaceId, runId: 'run_9', attempt: 1 });

    await expect(comment('run_9', 1)).rejects.toThrow(/for attempt 1 is over/);
    await expect(comment('run_9', 2)).resolves.toEqual({
      outcome: 'answered',
      output: 'https://linear.app/c/1',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('sends nothing for a run whose end was received before anything was granted to it', async () => {
    await post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      secretBoundTo('api.linear.app'),
    );

    await app
      .get<RunGrantsPort>(RUN_GRANTS)
      .endedFor({ workspaceId, runId: 'run_10', attempt: 1 });

    await expect(comment('run_10', 1)).rejects.toThrow(/has ended/);
    expect(fetch).not.toHaveBeenCalled();

    const stored = firstOf(
      await db
        .select({ endedAt: schema.runGrants.endedAt })
        .from(schema.runGrants)
        .where(eq(schema.runGrants.runId, 'run_10')),
    );

    expect(stored?.endedAt).toBeInstanceOf(Date);
  });

  it('sends nothing where the secret is bound to another host', async () => {
    await post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      secretBoundTo('uploads.linear.app'),
    );

    await expect(comment()).resolves.toEqual({
      outcome: 'failed',
      failure: {
        blocked: true,
        mayHaveTakenEffect: false,
        reason: 'Secret LINEAR_API_KEY is not bound to https://api.linear.app.',
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends nothing to another port of the host, and says what to do', async () => {
    await post(
      `/api/v1/resources/workspaces/${workspaceId}/secrets`,
      secretBoundTo('api.linear.app'),
    );
    await post(`/api/v1/resources/teams/${workspaceId}/integrations`, {
      ...LINEAR,
      integration: 'moved',
      actions: {
        comment: {
          request: {
            ...LINEAR.actions.comment.request,
            url: 'https://api.linear.app:8443/graphql',
          },
        },
      },
    }).expect(201);

    await expect(comment('run_1', 1, 'moved.comment')).resolves.toEqual({
      outcome: 'failed',
      failure: {
        blocked: true,
        mayHaveTakenEffect: false,
        reason:
          'Secret LINEAR_API_KEY is bound to api.linear.app, but only on port 443. Spotlight did not send it to port 8443. Serve the address on port 443, and remove the port from the URL.',
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends nothing where the workspace has no such secret', async () => {
    await expect(comment()).rejects.toThrow(/Secret LINEAR_API_KEY not found/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('encrypts the tokens of an integration connection under the data key of the workspace', async () => {
    const connections = app.get<IntegrationConnectionRepository>(
      INTEGRATION_CONNECTIONS,
    );

    await connections.save(
      IntegrationConnection.connectFrom({
        workspaceId: WorkspaceId.of(workspaceId),
        teamId: TeamId.of(workspaceId),
        integration: IntegrationKey.of('slack'),
        owner: ConnectionOwner.team(),
        client: OAuth2ClientId.of('client_1'),
        tokens: OAuthTokens.of({
          accessToken: 'xoxb-encrypted-1',
          refreshToken: 'xoxe-encrypted-1',
        }),
        agreed: goingTo('https://api.linear.app'),
        at: new Date('2026-09-01T00:00:00.000Z'),
      }),
    );

    const row = firstOf(
      await db
        .select()
        .from(schema.integrationConnection)
        .where(
          and(
            eq(schema.integrationConnection.teamId, workspaceId),
            eq(schema.integrationConnection.integration, 'slack'),
          ),
        ),
    );
    const read = await connections.of(
      TeamId.of(workspaceId),
      IntegrationKey.of('slack'),
      ConnectionOwner.team(),
    );

    expect(row?.accessToken).not.toContain('xoxb-encrypted-1');
    expect(row?.refreshToken).not.toContain('xoxe-encrypted-1');
    expect(read?.accessToken.value).toBe('xoxb-encrypted-1');
    expect(read?.refreshToken?.value).toBe('xoxe-encrypted-1');
  });
});
