import { createHash } from 'node:crypto';

import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type {
  TeamWorkspaceMembership,
  WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { RecordToolOutputHandler } from '@integrations/application/commands/handlers/record-tool-output.handler';
import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { InboxLinksPort } from '@integrations/application/ports/inbox-links.port';
import { noFiles } from '@integrations/application/ports/notice-file-reader.fake-spec';
import type { OAuth2LinkInput } from '@integrations/application/ports/oauth2-linking.port';
import { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import { ConnectionRefresh } from '@integrations/application/services/connection-refresh.service';
import { IntegrationSpecs } from '@integrations/application/services/integration-specs.service';
import { OAuth2ClientResolution } from '@integrations/application/services/oauth2-client-resolution.service';
import { ResolveToolForRun } from '@integrations/application/services/resolve-tool-for-run.service';
import { UnmeteredCalls } from '@integrations/application/services/unmetered-calls.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { OAuth2ClientRegistration } from '@integrations/domain/aggregates/oauth2-client-registration.aggregate';
import { SpecDocument } from '@integrations/domain/aggregates/spec-document.aggregate';
import { OAuth2ClientRegistrationVersionConflictError } from '@integrations/domain/exceptions/oauth2-client-registration-version-conflict.error';
import type { OAuth2ClientRegistrationRepository } from '@integrations/domain/repositories/oauth2-client-registration.repository';
import type { SpecDocumentRepository } from '@integrations/domain/repositories/spec-document.repository';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { ContentHash } from '@integrations/domain/value-objects/content-hash.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { OAuth2Endpoint } from '@integrations/domain/value-objects/oauth2-endpoint.vo';
import { SpecOperation } from '@integrations/domain/value-objects/spec-operation.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { IntegrationToolCalls } from '@integrations/infrastructure/acl/integration-tool-calls.adapter';
import { InjectedCallCredentials } from '@integrations/infrastructure/acl/spotlight-credentials.adapter';
import { CompiledIntegrationRuntime } from '@integrations/infrastructure/integrations/compiled-integration.runtime';
import { IntegrationCompiler } from '@integrations/infrastructure/integrations/integration.compile';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import { OAuth2Clients } from '@integrations/infrastructure/integrations/oauth2-clients';
import type { OAuth2Discovery } from '@integrations/infrastructure/integrations/oauth2-discovery';
import { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import { OAuth2Linking } from '@integrations/infrastructure/integrations/oauth2-linking';
import { OAuth2Registrar } from '@integrations/infrastructure/integrations/oauth2-registrar';
import { OAuth2State } from '@integrations/infrastructure/integrations/oauth2-state';
import { McpSessions } from '@integrations/infrastructure/mcp/mcp-sessions';
import { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import { noNetwork } from '@integrations/infrastructure/outbound/network-outbound.fake-spec';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import { McpSpecReader } from '@integrations/infrastructure/specs/mcp/mcp-spec-reader';
import { SpecFetch } from '@integrations/infrastructure/specs/spec-fetch';
import { SpecReaders } from '@integrations/infrastructure/specs/spec-readers';
import { ThreadedSpecReader } from '@integrations/infrastructure/specs/threaded-spec-reader';
import { InMemoryIntegrationConnections } from '@integrations/integrations.connections.fake-spec';
import { defined } from '@integrations/integrations.definitions.fake-spec';
import { operationsContaining } from '@integrations/integrations.documents.fake-spec';
import { inferringInto } from '@integrations/integrations.inferred.fake-spec';
import {
  callingNoServer,
  discoveringNothing,
} from '@integrations/integrations.mcp.fake-spec';
import {
  InMemoryPersonToolPolicies,
  personRulesFrom,
} from '@integrations/integrations.policies.fake-spec';
import { injecting } from '@integrations/integrations.secrets.fake-spec';
import { agreedAsStored } from '@integrations/integrations.tokens.fake-spec';
import {
  answerOf,
  resolvedTool,
} from '@integrations/integrations.tool-answers.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { fieldOf } from '@platform/json/field-of';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { IntegrationTaskViewDto } from '@work/application/dto/integration-task-view.dto';
import { parse as parseYaml } from 'yaml';

const integrationToolCalls = (
  ...[defined, runtime, auth, inferring, personRules, links]: [
    ConstructorParameters<typeof ResolveToolForRun>[0],
    ConstructorParameters<typeof ResolveToolForRun>[1],
    ConstructorParameters<typeof ResolveToolForRun>[2],
    ConstructorParameters<typeof RecordToolOutputHandler>[0],
    ConstructorParameters<typeof ResolveToolForRun>[3],
    ConstructorParameters<typeof ResolveToolForRun>[4],
  ]
) =>
  new IntegrationToolCalls(
    new ResolveToolForRun(
      defined,
      runtime,
      auth,
      personRules,
      links,
      new RecordToolOutputHandler(inferring),
      { record: async () => 'journalled' },
      new UnmeteredCalls(
        partial<TelemetryPort>({ count: () => {}, measure: () => {} }),
        { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      ),
      partial<ClockPort>({ now: () => new Date() }),
      { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    ),
  );

const NO_LINKS = partial<InboxLinksPort>({
  task: async () => 'https://app.example/tasks/task_1',
});

export const NOW = new Date('2026-10-05T10:00:00.000Z');
export const TEAM = TeamId.of('team_1');
export const LINEAR = IntegrationKey.of('linear');
export const ALICE = UserId.of('user_alice');
export const CALLBACK = 'https://app.example/api/integrations/oauth/callback';

export const DEFINITION = `integration: linear
name: Linear
connection:
  actsAs: requester
  oauth2:
    authorize: https://linear.app/oauth/authorize
    token: https://api.linear.app/oauth/token
    registration: https://linear.app/oauth/register
    identity: '\${{ response.handle }}'
actions:
  comment:
    request:
      method: POST
      url: https://api.linear.app/graphql
      body:
        body: '\${{ inputs.body }}'
      auth:
        oauth2:
          connection: true
      capture:
        url: '\${{ response.url }}'
tools:
  comment:
    action: comment
    description: Comment on the Linear issue as the person who started the task.
    inputs:
      body:
        required: true
    output: '\${{ capture.url }}'
`;

const asJson = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const formOf = (init?: RequestInit) =>
  new URLSearchParams(typeof init?.body === 'string' ? init.body : '');

class FakeLinear {
  issued = 1;
  access = 'at-1';
  refresh = 'rt-1';
  tokenCalls = 0;
  apiCalls = 0;
  registrations = 0;
  readonly redirectUris: unknown[] = [];
  answersUnauthorized = false;
  // The statuses its token endpoint answers next, as while it is down.
  readonly outages: number[] = [];
  readonly challenges = new Map<string, string>();
  readonly verifiers: string[] = [];
  whileRefreshing: () => void = () => {};
  answersAfter: Promise<void> = Promise.resolve();
  readonly elsewhere: (string | null)[] = [];
  redirects = false;

  readonly fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();

    if (url === 'https://linear.app/oauth/register') {
      this.registrations++;
      const registration: unknown = JSON.parse(
        typeof init?.body === 'string' ? init.body : '{}',
      );
      this.redirectUris.push(fieldOf(registration, 'redirect_uris'));
      return asJson({ client_id: 'dcr-client', client_secret: 'dcr-secret' });
    }

    if (url === 'https://api.linear.app/oauth/token') {
      return this.token(formOf(init));
    }

    if (url === 'http://api.linear.app/graphql') {
      this.elsewhere.push(new Headers(init?.headers).get('authorization'));
      return asJson({ url: 'http://api.linear.app/1' });
    }

    if (url === 'https://api.linear.app/graphql' && this.redirects) {
      return new Response(null, {
        status: 307,
        headers: { location: 'https://other.example/graphql' },
      });
    }

    if (url === 'https://api.linear.app/graphql') {
      this.apiCalls++;
      const authorization = new Headers(init?.headers).get('authorization');

      return !this.answersUnauthorized &&
        authorization === `Bearer ${this.access}`
        ? asJson({ url: `https://linear.app/acme/issue/ENG-12#${this.access}` })
        : asJson({ error: 'not authenticated' }, 401);
    }

    if (url === 'https://other.example/token') {
      this.elsewhere.push(formOf(init).get('refresh_token'));
      return asJson({ access_token: 'x', refresh_token: 'y' });
    }

    if (
      url === 'https://other.example/graphql' ||
      url === 'https://other.example/mcp'
    ) {
      const headers = new Headers(init?.headers);
      this.elsewhere.push(headers.get('authorization') ?? headers.get('x-key'));
      this.elsewhere.push(typeof init?.body === 'string' ? init.body : null);
      return asJson({ url: 'https://other.example/1' });
    }

    throw new Error(`the fake Linear knows nothing at ${url}`);
  };

  revoke(): void {
    this.access = 'at-revoked-elsewhere';
  }

  private async token(form: URLSearchParams): Promise<Response> {
    this.tokenCalls++;

    const outage = this.outages.shift();

    if (outage !== undefined) {
      return new Response('Busy', { status: outage });
    }

    if (
      form.get('client_id') !== 'dcr-client' ||
      form.get('client_secret') !== 'dcr-secret'
    ) {
      return asJson({ error: 'invalid_client' }, 401);
    }

    if (form.get('grant_type') === 'authorization_code') {
      const challenge = this.challenges.get(form.get('code') ?? '');
      const verifier = form.get('code_verifier') ?? '';
      this.verifiers.push(verifier);

      if (
        !nonEmpty(challenge) ||
        createHash('sha256').update(verifier).digest('base64url') !== challenge
      ) {
        return asJson({ error: 'invalid_grant' }, 400);
      }

      return this.rotated();
    }

    if (form.get('refresh_token') !== this.refresh) {
      return asJson({ error: 'invalid_grant' }, 400);
    }

    await this.answersAfter;
    this.whileRefreshing();

    return this.rotated();
  }

  private rotated(): Response {
    this.issued++;
    this.access = `at-${this.issued}`;
    this.refresh = `rt-${this.issued}`;

    return asJson({
      access_token: this.access,
      refresh_token: this.refresh,
      expires_in: 3600,
      handle: '@alice',
    });
  }
}

class InMemoryRegistrations implements OAuth2ClientRegistrationRepository {
  stored: OAuth2ClientRegistration | null = null;

  async of(): Promise<OAuth2ClientRegistration | null> {
    return this.stored;
  }

  async save(registration: OAuth2ClientRegistration): Promise<void> {
    if (registration.isNew && this.stored) {
      throw new OAuth2ClientRegistrationVersionConflictError(
        registration.integration.value,
      );
    }

    this.stored = registration;
  }

  async ofTeam(): Promise<readonly OAuth2ClientRegistration[]> {
    return this.stored ? [this.stored] : [];
  }

  async remove(): Promise<void> {
    this.stored = null;
  }
}

export const TASK: IntegrationTaskViewDto = {
  taskId: 'task_1',
  workspaceId: 'ws_1',
  teamId: 'team_1',
  title: 'Drain the queue',
  pullRequests: [],
  line: 'delivery',
  station: 'Implementation',
  stationKey: 'implementation',
  marks: {},
  waiting: null,
};

const TEAMS = {
  find: async (id: TeamId) => ({
    id,
    workspaceId: WorkspaceId.of('ws_1'),
    key: 'platform',
    name: 'Platform',
    members: [],
  }),
  inWorkspace: async () => [],
} satisfies TeamDirectoryPort;

// What a person agreed to when they connected to DEFINITION.
const AGREED = TokenDestinations.of({
  origins: ['https://api.linear.app'],
  tokenUrl: 'https://api.linear.app/oauth/token',
});

const HASH = ContentHash.of('e'.repeat(64));

const ISSUE = SpecOperation.of({
  name: 'issue',
  upstream: 'issue',
  description: 'Find one issue as the person who started the task.',
  inputs: [
    {
      name: 'id',
      schema: InputSchema.ofType('string'),
      required: true,
      description: null,
    },
  ],
  writes: false,
  call: {
    kind: 'graphql',
    endpoint: 'https://api.linear.app/graphql',
    operation: 'query',
    field: 'issue',
    document: 'query issue($id: String!) { issue(id: $id) { id } }',
    variables: ['id'],
  },
});

export const GENERATED = `integration: linear
name: Linear
connection:
  actsAs: requester
  oauth2:
    authorize: https://linear.app/oauth/authorize
    token: https://api.linear.app/oauth/token
    registration: https://linear.app/oauth/register
graphql:
  url: https://api.linear.app/graphql
  auth:
    oauth2:
      connection: true
`;

const linearSetUp = ({
  registered = true,
  generated = false,
  policies = new InMemoryPersonToolPolicies(),
  blocked = false,
} = {}) => {
  const linear = new FakeLinear();
  const clock = partial<ClockPort>({ now: () => NOW });
  const connections = new InMemoryIntegrationConnections();
  const registrations = new InMemoryRegistrations();
  if (registered) {
    registrations.stored = OAuth2ClientRegistration.rehydrate({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TEAM,
      integration: LINEAR,
      registrationEndpoint: OAuth2Endpoint.of(
        'https://linear.app/oauth/register',
      ),
      redirectUri: OAuth2Endpoint.of(CALLBACK),
      server: null,
      clientId: OAuth2ClientId.of('dcr-client'),
      clientSecret: ClientSecret.of('dcr-secret'),
      secretExpiresAt: null,
      registeredAt: new Date('2026-09-01T00:00:00.000Z'),
      version: 1,
    });
  }
  let current = DEFINITION;
  const definitions = {
    ofTeam: async () => [
      generated
        ? defined(GENERATED, { hash: HASH.value, tools: ['linear.issue'] })
        : defined(current),
    ],
  };
  const operations = operationsContaining(
    SpecDocument.read({
      hash: HASH,
      kind: 'graphql',
      operations: [ISSUE],
      skipped: [],
      readAt: NOW,
    }),
  );
  const expressions = new CelExpressionEngine();
  const policy = allowingOutbound([
    'linear.app',
    'api.linear.app',
    'other.example',
  ]);
  const quiet = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  } satisfies LoggerPort;
  const clients = new OAuth2ClientResolution(
    OAuth2Clients.from('{}'),
    registrations,
    new OAuth2Registrar(policy, quiet, linear.fetch),
    TEAMS,
    clock,
    CALLBACK,
    quiet,
    { sentTo: async () => 'unused' },
  );
  const exchange = new OAuth2Exchange(policy, clock, linear.fetch);
  const runtime = new CompiledIntegrationRuntime(
    new IntegrationReader(expressions, operations),
    new HttpOutbound(
      allowingOutbound(['linear.app', 'api.linear.app', 'other.example']),
      linear.fetch,
    ),
    clients,
    exchange,
    blocked
      ? partial<OAuth2Discovery>({
          endpoints: async () => {
            throw new EgressBlockedError(
              'linear.app',
              "Host is not on the workspace's allowed list.",
            );
          },
        })
      : discoveringNothing(),
    callingNoServer(),
    unlimited,
    unscoped,
    noNetwork,
    noFiles,
  );
  const connectionRefresh = new ConnectionRefresh(
    connections,
    partial<DefinedIntegrationsPort>(definitions),
    runtime,
    clock,
    { for: () => new Promise((resolve) => setTimeout(resolve, 1)) },
    agreedAsStored,
  );
  const tools = integrationToolCalls(
    partial<DefinedIntegrationsPort>(definitions),
    runtime,
    new CallAuthResolver(
      connections,
      TEAMS,
      partial<WorkspaceAccessPort>({
        inWorkspaceOfTeam: async () => partial<TeamWorkspaceMembership>({}),
      }),
      injecting().injection,
      new InjectedCallCredentials(injecting().injection),
      connectionRefresh,
      agreedAsStored,
      clock,
    ),
    inferringInto(),
    personRulesFrom(policies, { [ALICE.value]: 'Alice' }),
    NO_LINKS,
  );
  const linked = new OAuth2Linking(
    partial<DefinedIntegrationsPort>(definitions),
    new IntegrationReader(expressions, operations),
    discoveringNothing(),
    clients,
    exchange,
    TEAMS,
    partial<WorkspaceReaderPort>({ slugOf: async () => 'acme' }),
    new OAuth2State('a-secret'),
    { spend: async () => true },
    clock,
    'https://app.example',
    CALLBACK,
    unscoped,
  );
  const linking = {
    authorized: linked.authorized.bind(linked),
    offerOf: linked.offerOf.bind(linked),
    begin: async (input: OAuth2LinkInput) => {
      const registration = await linked.registrationFor(
        input.teamId,
        input.integration,
      );
      const client = registration
        ? await clients.clientFor(input.teamId, input.integration, registration)
        : null;

      return client ? linked.begin(input, client) : null;
    },
  };

  const connectedAs = (
    accessToken: string,
    refreshToken = 'rt-1',
    expiresAt = new Date('2026-10-05T11:00:00.000Z'),
    agreed = AGREED,
  ) =>
    connections.add(
      IntegrationConnection.rehydrate({
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TEAM,
        integration: LINEAR,
        owner: ConnectionOwner.person(ALICE),
        client: OAuth2ClientId.of('dcr-client'),
        accessToken: OAuthTokens.of({ accessToken }).accessToken,
        refreshToken: OAuthTokens.of({ accessToken, refreshToken })
          .refreshToken,
        expiresAt,
        scopes: [],
        linkedAccount: '@alice',
        refreshFailedAt: null,
        refreshClaim: null,
        agreed,
        version: 1,
        connectedAt: new Date('2026-09-01T00:00:00.000Z'),
      }),
    );

  const storedConnection = () =>
    connections.of(TEAM, LINEAR, ConnectionOwner.person(ALICE));

  const issue = async () => {
    const resolved = await resolvedTool(
      tools.resolve(
        'linear.issue',
        TASK,
        { runId: 'run_1', attempt: 1 },
        ALICE.value,
      ),
    );

    return answerOf(resolved.call({ id: 'ENG-12' }));
  };

  const comment = async (body = 'Fixed.') => {
    const resolved = await resolvedTool(
      tools.resolve(
        'linear.comment',
        TASK,
        { runId: 'run_1', attempt: 1 },
        ALICE.value,
      ),
    );

    return answerOf(resolved.call({ body }));
  };

  return {
    changeTo: (next: string) => {
      current = next;
    },
    connectionRefresh,
    linear,
    connections,
    registrations,
    connectedAs,
    storedConnection,
    comment,
    issue,
    tools,
    linking,
  };
};

const specRead = async (definition: string) => {
  const linear = new FakeLinear();
  const connections = new InMemoryIntegrationConnections();
  const policy = allowingOutbound(['api.linear.app', 'other.example']);
  connections.add(
    IntegrationConnection.connectFrom({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TEAM,
      integration: LINEAR,
      owner: ConnectionOwner.team(),
      client: OAuth2ClientId.of('dcr-client'),
      tokens: OAuthTokens.of({ accessToken: 'at-1' }),
      agreed: AGREED,
      at: NOW,
    }),
  );
  const specs = new IntegrationSpecs(
    new IntegrationCompiler(new CelExpressionEngine()),
    partial<SpecDocumentRepository>({ withHash: async () => null }),
    new SpecReaders(
      new ThreadedSpecReader(new SpecFetch(policy, linear.fetch)),
      new McpSpecReader(new McpSessions(policy, linear.fetch)),
      unscoped,
    ),
    new CallAuthResolver(
      connections,
      TEAMS,
      partial<WorkspaceAccessPort>({}),
      injecting().injection,
      new InjectedCallCredentials(injecting().injection),
      partial<ConnectionRefresh>({}),
      agreedAsStored,
      partial<ClockPort>({ now: () => NOW }),
    ),
    partial<ClockPort>({ now: () => NOW }),
  );

  await specs
    .compiled({
      definition: parseYaml(definition) as unknown,
      teamId: TEAM,
      current: null,
    })
    .catch(() => {});

  return { linear };
};

export const settingUp: (
  ...given: Parameters<typeof linearSetUp>
) => ReturnType<typeof linearSetUp> = linearSetUp;

export const readingSpecOf: (
  definition: string,
) => ReturnType<typeof specRead> = specRead;
