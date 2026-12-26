import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import { teamAccess } from '@identity/application/ports/workspace-access.fake-spec';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import { RefreshIntegrationSpecHandler } from '@integrations/application/commands/handlers/refresh-integration-spec.handler';
import { UpdateIntegrationHandler } from '@integrations/application/commands/handlers/update-integration.handler';
import { RefreshIntegrationSpecCommand } from '@integrations/application/commands/refresh-integration-spec.command';
import { UpdateIntegrationCommand } from '@integrations/application/commands/update-integration.command';
import { noFiles } from '@integrations/application/ports/notice-file-reader.fake-spec';
import { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import type { ConnectionRefresh } from '@integrations/application/services/connection-refresh.service';
import type { EnabledTools } from '@integrations/application/services/enabled-tools.service';
import { IntegrationSpecs } from '@integrations/application/services/integration-specs.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { IntegrationDefinition } from '@integrations/domain/aggregates/integration-definition.aggregate';
import { SpecDocument } from '@integrations/domain/aggregates/spec-document.aggregate';
import type { IntegrationDefinitionRepository } from '@integrations/domain/repositories/integration-definition.repository';
import type { ApiSpecKind } from '@integrations/domain/value-objects/api-spec.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { ContentHash } from '@integrations/domain/value-objects/content-hash.vo';
import { IntegrationDefinitionId } from '@integrations/domain/value-objects/integration-definition-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { SpecFetchResult } from '@integrations/domain/value-objects/spec-fetch-result.vo';
import { SpecOperation } from '@integrations/domain/value-objects/spec-operation.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { ToolUses } from '@integrations/domain/value-objects/tool-uses.vo';
import { InjectedCallCredentials } from '@integrations/infrastructure/acl/spotlight-credentials.adapter';
import { CompiledIntegrationRuntime } from '@integrations/infrastructure/integrations/compiled-integration.runtime';
import { IntegrationCompiler } from '@integrations/infrastructure/integrations/integration.compile';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import { McpSessions } from '@integrations/infrastructure/mcp/mcp-sessions';
import { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import { noNetwork } from '@integrations/infrastructure/outbound/network-outbound.fake-spec';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import { McpSpecReader } from '@integrations/infrastructure/specs/mcp/mcp-spec-reader';
import { SpecFetch } from '@integrations/infrastructure/specs/spec-fetch';
import { SpecReaders } from '@integrations/infrastructure/specs/spec-readers';
import { ThreadedSpecReader } from '@integrations/infrastructure/specs/threaded-spec-reader';
import { clientsFrom } from '@integrations/integrations.clients.fake-spec';
import { InMemoryIntegrationConnections } from '@integrations/integrations.connections.fake-spec';
import { mappingOf } from '@integrations/integrations.definitions.fake-spec';
import {
  documentsContaining,
  operationsContaining,
} from '@integrations/integrations.documents.fake-spec';
import {
  callingNoServer,
  discoveringNothing,
} from '@integrations/integrations.mcp.fake-spec';
import { injecting } from '@integrations/integrations.secrets.fake-spec';
import {
  agreedAsStored,
  goingTo,
} from '@integrations/integrations.tokens.fake-spec';
import { answerOf } from '@integrations/integrations.tool-answers.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { fieldOf } from '@platform/json/field-of';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { actorFor } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TEAM = TeamId.of('team_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const TRACKER = IntegrationKey.of('tracker');
const NOW = new Date('2026-10-05T10:00:00.000Z');
const HASH = ContentHash.of('e'.repeat(64));
const IN_USE = ToolUses.of([
  {
    tool: ToolName.of('tracker.search'),
    by: 'the station delivery/implementation',
  },
]);

// The old host stays one of the hosts, so that only the move itself stops a call to it.
const at = (host: string, kind: ApiSpecKind) =>
  mappingOf(`integration: tracker
name: Tracker
connection:
  oauth2:
    authorize: https://old.example/authorize
    token: https://old.example/token
    hosts: [old.example]
${kind}:
  url: https://${host}/api
${kind === 'openapi' ? `  baseUrl: https://${host}/v1\n` : ''}  auth:
    oauth2:
      connection: true
`);

const SEARCH = {
  mcp: SpecOperation.of({
    name: 'search',
    upstream: 'search',
    description: 'Searches.',
    inputs: [],
    writes: false,
    call: { kind: 'mcp', tool: 'search' },
  }),
  graphql: SpecOperation.of({
    name: 'search',
    upstream: 'search',
    description: 'Searches.',
    inputs: [],
    writes: false,
    call: {
      kind: 'graphql',
      endpoint: 'https://old.example/api',
      operation: 'query',
      field: 'search',
      document: 'query search { search }',
      variables: [],
    },
  }),
  openapi: SpecOperation.of({
    name: 'search',
    upstream: 'search',
    description: 'Searches.',
    inputs: [],
    writes: false,
    call: {
      kind: 'http',
      method: 'GET',
      server: 'https://old.example/v1',
      path: '/search',
      params: [],
      body: null,
    },
  }),
};

// An MCP server with one tool, on each host. It notes what it gets.
const servingMcp = () => {
  const got: string[] = [];

  return {
    got,
    fetch: async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = input instanceof Request ? input.url : input.toString();
      const asked: unknown = JSON.parse(
        typeof init?.body === 'string' ? init.body : '{}',
      );
      const method = fieldOf(asked, 'method');
      got.push(
        `${new URL(url).host} ${String(method)} ${new Headers(init?.headers).get('authorization')}`,
      );

      return method === 'notifications/initialized'
        ? new Response(null, { status: 202 })
        : new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: fieldOf(asked, 'id'),
              result:
                method === 'initialize'
                  ? {
                      protocolVersion: '2025-06-18',
                      capabilities: { tools: {} },
                      serverInfo: { name: 'tracker', version: '2' },
                    }
                  : {
                      tools: ['search', 'close'].map((name) => ({
                        name,
                        description: name,
                        inputSchema: { type: 'object', properties: {} },
                      })),
                    },
            }),
            { headers: { 'content-type': 'application/json' } },
          );
    },
  };
};

const usingTools = (kind: ApiSpecKind = 'mcp') => {
  const compiler = new IntegrationCompiler(new CelExpressionEngine());
  const before = compiler.compile(at('old.example', kind), null);

  if (!before.ok || !before.spec) {
    throw new Error('the definition does not compile');
  }

  let stored = IntegrationDefinition.rehydrate({
    id: IntegrationDefinitionId.of('integration_1'),
    teamId: TEAM,
    integration: TRACKER,
    document: before.document,
    tools: [ToolName.of('tracker.search')],
    reading: SpecFetchResult.read({
      spec: before.spec,
      hash: HASH,
      readAt: NOW,
    }),
    relistsTools: true,
    version: 3,
  });
  let saves = 0;
  const definitions = partial<IntegrationDefinitionRepository>({
    withId: async () => stored,
    of: async () => stored,
    save: async (changed) => {
      stored = changed;
      saves += 1;
    },
  });
  const server = servingMcp();
  const policy = allowingOutbound(['old.example', 'new.example']);
  const clock = partial<ClockPort>({ now: () => NOW });
  const connections = new InMemoryIntegrationConnections();
  const connect = (host: string) =>
    connections.add(
      IntegrationConnection.connectFrom({
        workspaceId: WORKSPACE,
        teamId: TEAM,
        integration: TRACKER,
        owner: ConnectionOwner.team(),
        client: OAuth2ClientId.of('c-1'),
        tokens: OAuthTokens.of({ accessToken: 'at-1' }),
        agreed: goingTo(`https://${host}`).refreshingAt(
          'https://old.example/token',
        ),
        at: NOW,
      }),
    );
  connect('old.example');
  const teams = partial<TeamDirectoryPort>({
    find: async (id) => ({
      id,
      workspaceId: WORKSPACE,
      key: 'core',
      name: 'Core',
      members: [],
    }),
  });
  const document = SpecDocument.read({
    hash: HASH,
    kind,
    operations: [SEARCH[kind]],
    skipped: [],
    readAt: NOW,
  });
  const auth = new CallAuthResolver(
    connections,
    teams,
    partial<WorkspaceAccessPort>({}),
    injecting().injection,
    new InjectedCallCredentials(injecting().injection),
    partial<ConnectionRefresh>({}),
    agreedAsStored,
    clock,
  );
  const specs = new IntegrationSpecs(
    compiler,
    documentsContaining(document),
    new SpecReaders(
      new ThreadedSpecReader(new SpecFetch(policy, server.fetch)),
      new McpSpecReader(new McpSessions(policy, server.fetch)),
      unscoped,
    ),
    auth,
    clock,
  );
  const called: string[] = [];
  const runtime = new CompiledIntegrationRuntime(
    new IntegrationReader(
      new CelExpressionEngine(),
      operationsContaining(document),
    ),
    new HttpOutbound(policy, async (input) => {
      called.push(input instanceof Request ? input.url : input.toString());
      return Response.json({ data: { search: 'found' } });
    }),
    clientsFrom(),
    partial<OAuth2Exchange>({}),
    discoveringNothing(),
    callingNoServer(),
    unlimited,
    unscoped,
    noNetwork,
    noFiles,
  );
  const transaction = { inTransaction: <T>(work: () => Promise<T>) => work() };
  const updating = new UpdateIntegrationHandler(
    teamAccess(TEAM, true),
    specs,
    definitions,
    partial<EnabledTools>({
      lock: async () => {},
      onTeam: async () => IN_USE,
    }),
    transaction,
    agreedAsStored,
  );
  const refreshing = new RefreshIntegrationSpecHandler(
    definitions,
    specs,
    teams,
    transaction,
  );

  const searchTool = async () => {
    const found = await runtime.lookupTool(
      [
        {
          id: 'integration_1',
          version: stored.version + saves,
          integration: TRACKER.value,
          definition: stored.document.fields,
          tools: stored.tools.map((each) => each.value),
          generatedFrom: stored.reading?.hash?.value ?? null,
          reading: null,
        },
      ],
      ToolName.of('tracker.search'),
      TEAM,
    );

    if (!found) {
      throw new Error('there is no tool');
    }

    return found;
  };

  return {
    called,
    searchTool,
    search: async () => {
      const found = await searchTool();

      return answerOf(
        found.attempt({}, await auth.of(TEAM, found.integration), null),
      );
    },
    got: server.got,
    connect,
    change: (definition: unknown) =>
      updating.execute(
        new UpdateIntegrationCommand(
          'integration_1',
          actorFor('user_1'),
          stored.version,
          definition,
        ),
      ),
    refresh: () =>
      refreshing.execute(
        new RefreshIntegrationSpecCommand(TEAM.value, TRACKER.value),
      ),
    tools: () => stored.tools.map((each) => each.value),
    problem: () => stored.reading?.problem ?? null,
  };
};

const NOT_AGREED =
  'was not read: The team account of Tracker is not allowed for new.example yet, so nothing was sent there. An admin must connect it again. Until then it keeps the tools that were read before';

describe('an API that moves to a host the team account did not agree to', () => {
  it.each(['mcp', 'graphql', 'openapi'] as const)(
    'keeps the tools in use of its %s, sends nothing there, and says why',
    async (kind) => {
      const { change, got, tools, problem } = usingTools(kind);

      expect(await change(at('new.example', kind))).toEqual({
        outcome: 'updated',
        id: 'integration_1',
      });
      expect(tools()).toEqual(['tracker.search']);
      expect(problem()).toBe(NOT_AGREED);
      expect(got).toEqual([]);
    },
  );

  it('keeps them while Spotlight looks again, and reads the new ones once the team account is connected', async () => {
    const { change, connect, refresh, got, tools, problem } = usingTools();
    await change(at('new.example', 'mcp'));

    await refresh();

    expect(tools()).toEqual(['tracker.search']);
    expect(problem()).toBe(NOT_AGREED);
    expect(got).toEqual([]);

    connect('new.example');
    await refresh();

    expect(tools()).toEqual(['tracker.search', 'tracker.close']);
    expect(problem()).toBeNull();
    expect(got).toContain('new.example tools/list Bearer at-1');
  });

  it.each(['graphql', 'openapi'] as const)(
    'makes no call with a kept tool of its %s, and names the host that nobody agreed to yet',
    async (kind) => {
      const { change, search, searchTool, called } = usingTools(kind);

      await search();
      expect(called).toHaveLength(1);

      await change(at('new.example', kind));

      await expect(search()).rejects.toThrow(
        'The team account of Tracker is not allowed for new.example yet, so nothing was sent there. An admin must connect it again.',
      );
      expect(called).toHaveLength(1);
      // So a person who has not agreed to it either is asked for the new host, and not for the old one.
      expect((await searchTool()).tokenGoesTo).toMatch('https://new.example/');
    },
  );

  it('does not keep the tools of an API of another kind', async () => {
    const { change } = usingTools('graphql');

    expect(await change(at('new.example', 'mcp'))).toMatchObject({
      outcome: 'in-use',
    });
  });
});
