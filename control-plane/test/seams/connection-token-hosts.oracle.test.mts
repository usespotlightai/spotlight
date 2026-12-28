import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
// Where the tokens of a person go while the integration they connected to changes, goes and comes back.
//
//   connected; now also uses files.example.com; calls it   // → nothing is sent, the person is asked
//   connected; now also uses files.example.com; connects   // → files.example.com gets the token
//   connected; another token address; the token runs out   // → the refresh token stays here
//   connected to a server that names the token address itself; an address is written out; the token runs out   // → the refresh token stays here
//   connected to such a server; it names another address once; the token runs out; it answers as before; the token runs out   // → refreshed both times where the person agreed
import type {
  TeamWorkspaceMembership,
  WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { FinishOAuth2ConnectionCommand } from '@integrations/application/commands/finish-oauth2-connection.command';
import { FinishOAuth2ConnectionHandler } from '@integrations/application/commands/handlers/oauth2-connection.handler';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import { noFiles } from '@integrations/application/ports/notice-file-reader.fake-spec';
import type { OAuth2ClientRegistrarPort } from '@integrations/application/ports/oauth2-client-registrar.port';
import type { OAuth2ClientSecretsPort } from '@integrations/application/ports/oauth2-client-secrets.port';
import type { OAuth2ClientsPort } from '@integrations/application/ports/oauth2-clients.port';
import { AgreedDestinations } from '@integrations/application/services/agreed-destinations.service';
import { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import { ConnectionRefresh } from '@integrations/application/services/connection-refresh.service';
import { OAuth2ClientResolution } from '@integrations/application/services/oauth2-client-resolution.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { OAuth2ClientRegistration } from '@integrations/domain/aggregates/oauth2-client-registration.aggregate';
import type { OAuth2ClientRegistrationRepository } from '@integrations/domain/repositories/oauth2-client-registration.repository';
import { AuthorizationServer } from '@integrations/domain/value-objects/authorization-server.vo';
import { ClientSecret } from '@integrations/domain/value-objects/client-secret.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { OAuth2Endpoint } from '@integrations/domain/value-objects/oauth2-endpoint.vo';
import { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { InjectedCallCredentials } from '@integrations/infrastructure/acl/spotlight-credentials.adapter';
import { CompiledIntegrationRuntime } from '@integrations/infrastructure/integrations/compiled-integration.runtime';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import { OAuth2Clients } from '@integrations/infrastructure/integrations/oauth2-clients';
import type { OAuth2Discovery } from '@integrations/infrastructure/integrations/oauth2-discovery';
import { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import { OAuth2Linking } from '@integrations/infrastructure/integrations/oauth2-linking';
import { OAuth2State } from '@integrations/infrastructure/integrations/oauth2-state';
import { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import { noNetwork } from '@integrations/infrastructure/outbound/network-outbound.fake-spec';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import { InMemoryIntegrationConnections } from '@integrations/integrations.connections.fake-spec';
import { defined } from '@integrations/integrations.definitions.fake-spec';
import { operationsContaining } from '@integrations/integrations.documents.fake-spec';
import {
  callingNoServer,
  discoveringNothing,
} from '@integrations/integrations.mcp.fake-spec';
import { injecting } from '@integrations/integrations.secrets.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const API = 'https://api.example.com';
const FILES = 'https://files.example.com';
const LOGIN = 'https://login.example.com';
// The token address in a wrong answer.
const ODD = 'https://odd.example.com/token';

// What the integration names: which server its two tools call, and which address gives and refreshes the token. The last two write no address out: a server names it, the one at API for the first of them.
const NAMED = {
  plain: { read: API, send: null, token: `${API}/token`, discovers: null },
  'with files': {
    read: API,
    send: FILES,
    token: `${API}/token`,
    discovers: null,
  },
  'with files only': {
    read: null,
    send: FILES,
    token: `${API}/token`,
    discovers: null,
  },
  'with another token address': {
    read: API,
    send: null,
    token: `${FILES}/token`,
    discovers: null,
  },
  'with a discovered token address': {
    read: API,
    send: null,
    token: `${LOGIN}/token`,
    discovers: API,
  },
  // Here the server for files names it, and names another address.
  'with an address that the files server names': {
    read: null,
    send: FILES,
    token: `${LOGIN}/files/token`,
    discovers: FILES,
  },
} as const;

type Named = keyof typeof NAMED;

const NAMES = [
  'plain',
  'with files',
  'with files only',
  'with another token address',
  'with a discovered token address',
] as const satisfies readonly Named[];

// What the server that names the token address itself does.
const ANSWERS = [
  'the server names another address',
  'the server answers as before',
] as const;

const STEPS = [
  ...NAMES,
  'deleted',
  'connects',
  'the token runs out',
  'reads',
  'sends',
] as const;

type Step = (typeof STEPS)[number] | (typeof ANSWERS)[number] | Named;

interface History {
  // How the integration was when the person connected, and whether a server connected them that did not store what they agreed to.
  readonly start: Named;
  readonly before: boolean;
  // Whether that server registered Spotlight at the service, and did not store for which address of a token.
  readonly registered: boolean;
  readonly steps: readonly Step[];
}

const isNamed = (step: Step): step is Named => step in NAMED;

// ---- What a person may expect

interface Told {
  readonly sent: readonly string[];
  readonly asked: string | null;
}

const NOTHING: Told = { sent: [], asked: null };

const hostOf = (server: string): string => server.replace('https://', '');

const owed = ({
  start,
  before,
  registered,
  steps,
}: History): readonly Told[] => {
  const serversOf = (named: Named): readonly string[] =>
    [NAMED[named].read, NAMED[named].send].filter((each) => each !== null);
  let named: Named | null = start;
  // What a server before did not store about a discovered address is not known.
  let agreed: { servers: readonly string[]; token: string | null } = {
    servers: serversOf(start),
    token: before && NAMED[start].discovers ? null : NAMED[start].token,
  };
  // A registration works only for the kind of address it was made for.
  let registeredForDiscovered = false;
  let odd = false;
  let over = false;
  let lost = false;

  // The address that renews the token, or null where none may.
  const renewedAt = (into: Named): string | null => {
    const { discovers } = NAMED[into];
    const token = discovers && odd ? ODD : NAMED[into].token;
    const known =
      !registered || registeredForDiscovered === (discovers !== null);

    // The answer of a server that they agreed to can be wrong. The address they agreed to still counts, and the person hears that the connection is lost only where that does not renew it.
    if (
      discovers !== null &&
      agreed.token !== null &&
      agreed.token !== token &&
      agreed.servers.includes(discovers)
    ) {
      lost = !known;
      return known ? agreed.token : null;
    }

    if (!known || token === ODD) {
      return null;
    }

    if (
      token === agreed.token ||
      (agreed.token === null &&
        discovers !== null &&
        agreed.servers.includes(discovers))
    ) {
      agreed = { ...agreed, token };
      return token;
    }

    return null;
  };

  return steps.map((step): Told => {
    if (isNamed(step)) {
      named = step;
      return NOTHING;
    }

    if (step === 'deleted') {
      named = null;
      return NOTHING;
    }

    if (
      step === 'the server names another address' ||
      step === 'the server answers as before'
    ) {
      odd = step === 'the server names another address';
      return NOTHING;
    }

    if (named === null) {
      over ||= step === 'the token runs out';
      return NOTHING;
    }

    const { read, send, token, discovers } = NAMED[named];

    if (step === 'connects') {
      agreed = { servers: serversOf(named), token };
      registeredForDiscovered = discovers !== null;
      over = false;
      lost = false;
      return NOTHING;
    }

    // An access token that is over is renewed only where the person agreed to, and works again afterwards.
    if (step === 'the token runs out') {
      const renewed = lost ? null : renewedAt(named);
      over = renewed === null;
      return renewed === null
        ? NOTHING
        : { sent: [`refresh token to ${renewed}`], asked: null };
    }

    const server = step === 'reads' ? read : send;

    if (server === null) {
      return NOTHING;
    }

    if (lost) {
      return { sent: [], asked: 'refresh-failed' };
    }

    if (!agreed.servers.includes(server)) {
      return { sent: [], asked: hostOf(server) };
    }

    if (over && discovers === null && token !== agreed.token) {
      const at = token.replace('/token', '');

      return {
        sent: [],
        asked: agreed.servers.includes(at) ? token : hostOf(at),
      };
    }

    const call = `access token to ${server}/call`;

    if (!over) {
      return { sent: [call], asked: null };
    }

    // The server refuses the old token once, and gets the renewed one if there is one.
    const renewed = renewedAt(named);
    over = renewed === null;

    return {
      sent:
        renewed === null ? [call] : [call, `refresh token to ${renewed}`, call],
      asked: null,
    };
  });
};

// ---- What the code does

const TEAM = TeamId.of('team_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const TRACKER = IntegrationKey.of('tracker');
const ALICE = UserId.of('user_alice');
const OWNER = ConnectionOwner.person(ALICE);
const START = Date.parse('2026-10-05T10:00:00.000Z');
const TWO_HOURS = 2 * 60 * 60 * 1000;

const actionAt = (name: string, server: string | null): string =>
  server === null
    ? ''
    : `  ${name}:
    request:
      method: POST
      url: ${server}/call
      auth:
        oauth2:
          connection: true
`;

const toolOf = (name: string, server: string | null): string =>
  server === null
    ? ''
    : `  ${name}:
    action: ${name}
    description: Does it as the person who started the task.
`;

// Each one is its own definition, as a change in the product is.
const definitionOf = (named: Named) => {
  const { read, send, token, discovers } = NAMED[named];
  const definition = defined(`integration: tracker
name: Tracker
connection:
  actsAs: requester
  oauth2:
${
  discovers === null
    ? `    authorize: https://example.com/authorize\n    token: ${token}`
    : '    discover: true'
}
${discovers === null ? '' : `mcp:\n  url: ${discovers}/mcp\n`}actions:
${actionAt('read', read)}${actionAt('send', send)}tools:
${toolOf('read', read)}${toolOf('send', send)}`);

  return { ...definition, id: `integration ${named}` };
};

const DEFINITIONS = {
  plain: definitionOf('plain'),
  'with files': definitionOf('with files'),
  'with files only': definitionOf('with files only'),
  'with another token address': definitionOf('with another token address'),
  'with a discovered token address': definitionOf(
    'with a discovered token address',
  ),
  'with an address that the files server names': definitionOf(
    'with an address that the files server names',
  ),
};

const expressions = new CelExpressionEngine();
const reader = new IntegrationReader(expressions, operationsContaining());
const policy = allowingOutbound([
  'api.example.com',
  'files.example.com',
  'login.example.com',
  'odd.example.com',
]);
const quiet = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const answering = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const DISCOVERED = AuthorizationServer.of({
  issuer: LOGIN,
  authorize: `${LOGIN}/authorize`,
  token: `${LOGIN}/token`,
});

const DISCOVERED_AT_FILES = AuthorizationServer.of({
  issuer: LOGIN,
  authorize: `${LOGIN}/authorize`,
  token: `${LOGIN}/files/token`,
});

// What a server names as long as it is right.
const rightAnswerOf = (discoverAt: string): AuthorizationServer =>
  new URL(discoverAt).origin === FILES ? DISCOVERED_AT_FILES : DISCOVERED;

const WRONG = AuthorizationServer.of({
  issuer: 'https://odd.example.com',
  authorize: 'https://odd.example.com/authorize',
  token: ODD,
});

const discoveryOf = (answers: (discoverAt: string) => AuthorizationServer) =>
  partial<OAuth2Discovery>({
    endpoints: async (oauth2) => {
      if (oauth2.discoverAt === null) {
        return discoveringNothing().endpoints(oauth2);
      }

      const { issuer, authorize, token } = answers(oauth2.discoverAt);

      return {
        issuer,
        authorize,
        token,
        scopes: [],
        identity: null,
        registration: null,
        resource: null,
        client: null,
        scopeSeparator: ' ',
        pkce: true,
      };
    },
  });

const registrationFor = (
  server: AuthorizationServer | null,
): OAuth2ClientRegistration =>
  OAuth2ClientRegistration.rehydrate({
    workspaceId: WORKSPACE,
    teamId: TEAM,
    integration: TRACKER,
    registrationEndpoint: OAuth2Endpoint.of(`${LOGIN}/register`),
    redirectUri: OAuth2Endpoint.of('https://app.example/callback'),
    server,
    clientId: OAuth2ClientId.of('c-1'),
    clientSecret: ClientSecret.of('s-1'),
    secretExpiresAt: null,
    registeredAt: new Date(START),
    version: 1,
  });

// All servers of the service. They note each token that reaches them, wherever in the request it is.
class Service {
  sent: string[] = [];
  issued = 0;
  over = false;

  readonly fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();
    const body =
      typeof init?.body === 'string' || init?.body instanceof URLSearchParams
        ? init.body.toString()
        : '';
    const carried = `${url} ${JSON.stringify([...new Headers(init?.headers)])} ${body}`;

    for (const kind of ['access', 'refresh']) {
      if (carried.includes(`${kind}-of-alice`)) {
        this.sent.push(`${kind} token to ${url}`);
      }
    }

    if (url.endsWith('/token')) {
      this.issued += 1;
      this.over = false;

      return answering({
        access_token: `access-of-alice-${this.issued}`,
        refresh_token: `refresh-of-alice-${this.issued}`,
        expires_in: 3600,
      });
    }

    return this.over ? answering({}, 401) : answering({ done: true });
  };
}

// A deployment with a client for each address that the service has, and none for the one in a wrong answer. Which addresses one client serves is not the subject here.
const clientAt = async (tokenUrl: string) =>
  tokenUrl === ODD ? null : { id: 'c-1', secret: 's-1' };

const OF_THE_DEPLOYMENT: OAuth2ClientsPort = {
  existingFor: (_teamId, _integration, { token }) => clientAt(token),
  existingAt: (_teamId, _integration, tokenUrl) => clientAt(tokenUrl),
};

const settingUp = (start: Named, registered: boolean) => {
  const service = new Service();
  let now = START;
  let named: Named | null = start;
  let isWrong = false;
  const discovery = discoveryOf((discoverAt) =>
    isWrong ? WRONG : rightAnswerOf(discoverAt),
  );
  const clock = partial<ClockPort>({ now: () => new Date(now) });
  const definitions = partial<DefinedIntegrationsPort>({
    ofTeam: async () => (named === null ? [] : [DEFINITIONS[named]]),
  });
  const teams = partial<TeamDirectoryPort>({
    find: async (id) => ({
      id,
      workspaceId: WORKSPACE,
      key: 'platform',
      name: 'Platform',
      members: [],
    }),
  });
  const access = partial<WorkspaceAccessPort>({
    inWorkspaceOfTeam: async () =>
      partial<TeamWorkspaceMembership>({
        workspaceId: WORKSPACE,
        teamId: TEAM,
        viewer: ALICE,
        isAdmin: false,
      }),
  });
  const connections = new InMemoryIntegrationConnections();
  let registration = registered ? registrationFor(null) : null;
  const registrations = partial<OAuth2ClientRegistrationRepository>({
    of: async () => registration,
  });
  const clients = registered
    ? new OAuth2ClientResolution(
        OAuth2Clients.from('{}'),
        registrations,
        partial<OAuth2ClientRegistrarPort>({}),
        teams,
        clock,
        'https://app.example/callback',
        quiet,
        partial<OAuth2ClientSecretsPort>({}),
      )
    : OF_THE_DEPLOYMENT;
  const exchange = new OAuth2Exchange(policy, clock, service.fetch);
  const runtime = new CompiledIntegrationRuntime(
    reader,
    new HttpOutbound(policy, service.fetch),
    clients,
    exchange,
    discovery,
    callingNoServer(),
    unlimited,
    unscoped,
    noNetwork,
    noFiles,
  );
  const destinations = new AgreedDestinations(
    connections,
    registrations,
    definitions,
    runtime,
    quiet,
  );
  const refresh = new ConnectionRefresh(
    connections,
    definitions,
    runtime,
    clock,
    { for: async () => {} },
    destinations,
  );
  const auth = new CallAuthResolver(
    connections,
    teams,
    access,
    injecting().injection,
    new InjectedCallCredentials(injecting().injection),
    refresh,
    destinations,
    clock,
  );
  const linking = new OAuth2Linking(
    definitions,
    reader,
    discovery,
    clients,
    exchange,
    teams,
    partial<WorkspaceReaderPort>({ slugOf: async () => 'acme' }),
    new OAuth2State('a-secret', () => now),
    { spend: async () => true },
    clock,
    'https://app.example',
    'https://app.example/callback',
    unscoped,
  );
  const finishing = new FinishOAuth2ConnectionHandler(
    linking,
    connections,
    access,
    definitions,
    runtime,
    { inTransaction: (work) => work() },
    clock,
    quiet,
  );

  const connect = async () => {
    const offer = await linking.offerOf(TEAM, TRACKER);

    if (!offer) {
      return;
    }

    if (registered) {
      registration = registrationFor(
        offer.discoveredAt === null ? null : rightAnswerOf(offer.discoveredAt),
      );
    }

    const begun = await linking.begin(
      {
        teamId: TEAM,
        integration: TRACKER,
        by: ALICE,
        owner: 'person',
        returnTo: null,
        agreed: offer.goesTo,
      },
      { id: 'c-1', secret: 's-1' },
      offer.authorize,
    );

    if (begun === null || begun === 'offer-changed') {
      throw new Error('the connection did not begin');
    }

    await finishing.execute(
      new FinishOAuth2ConnectionCommand(
        new URL(begun.url).searchParams.get('state') ?? '',
        'the-code',
        begun.nonce,
        ALICE.value,
      ),
    );
  };

  const stored = () => connections.of(TEAM, TRACKER, OWNER);

  // As the server before stored a connection.
  const forgetAgreement = async () => {
    const connection = await stored();
    registration = registered ? registrationFor(null) : null;

    if (!connection) {
      throw new Error('there is no connection');
    }

    connections.add(
      IntegrationConnection.rehydrate({
        workspaceId: connection.workspaceId,
        teamId: connection.teamId,
        integration: connection.integration,
        owner: connection.owner,
        client: connection.client,
        accessToken: connection.accessToken,
        refreshToken: connection.refreshToken,
        expiresAt: connection.expiresAt,
        scopes: connection.scopes,
        linkedAccount: connection.linkedAccount,
        refreshFailedAt: null,
        refreshClaim: null,
        agreed: null,
        version: connection.version,
        connectedAt: connection.connectedAt,
      }),
    );
  };

  const call = async (tool: string): Promise<string | null> => {
    const found = await runtime.lookupTool(
      await definitions.ofTeam(TEAM),
      ToolName.of(`tracker.${tool}`),
      TEAM,
    );

    if (!found) {
      return null;
    }

    const chosen = await auth.connectionFor(
      TEAM,
      found.integration,
      ALICE,
      found.tokenGoesTo,
    );

    if (chosen.kind === 'missing') {
      return chosen.missing.because === 'new-host'
        ? chosen.missing.host
        : chosen.missing.because;
    }

    const attempt = await found.attempt(
      {},
      await auth.forRun(
        {
          teamId: TEAM,
          workspaceId: WORKSPACE,
          run: RunAttemptRef.of(RunId.of('run_1'), 1),
          injectedSecrets: [],
        },
        found.integration,
        chosen.connection,
      ),
      null,
    );

    const refusedTwice =
      attempt.kind === 'failed' &&
      attempt.fact.kind === 'upstream' &&
      attempt.fact.status === 401;

    if (attempt.kind !== 'answered' && !refusedTwice) {
      throw new Error(`the call ended as ${JSON.stringify(attempt)}`);
    }

    return null;
  };

  return {
    service,
    connect,
    forgetAgreement,
    call,
    change: async (next: Named | null) => {
      await destinations.settleBeforeChangeOf(TEAM, TRACKER);
      named = next;
    },
    answersWrongly: (wrongly: boolean) => {
      isWrong = wrongly;
    },
    runOut: async () => {
      now += TWO_HOURS;
      service.over = true;
      const connection = await stored();

      if (connection) {
        await refresh.ahead(connection);
      }
    },
  };
};

// Nobody connects while the answer is wrong, as the client is of another server.
const connectsWhileWrong = (steps: readonly Step[]): boolean => {
  let wrong = false;

  return steps.some((step) => {
    if (step === 'the server names another address') {
      wrong = true;
    }

    if (step === 'the server answers as before') {
      wrong = false;
    }

    return step === 'connects' && wrong;
  });
};

const HISTORIES: readonly History[] = [
  ...NAMES.flatMap((start) =>
    [false, true].flatMap((before) =>
      sequences(STEPS, 3).map((steps) => ({
        start,
        before,
        registered: false,
        steps,
      })),
    ),
  ),
  ...sequences(STEPS, 3).map((steps) => ({
    start: 'with a discovered token address' as const,
    before: true,
    registered: true,
    steps,
  })),
  ...NAMES.flatMap((change) =>
    sequences(STEPS, 3)
      .filter((steps) => steps.length === 3)
      .map((steps) => ({
        start: 'plain' as const,
        before: false,
        registered: false,
        steps: [change, ...steps],
      })),
  ),
  ...[
    { before: false, registered: false },
    { before: true, registered: false },
    { before: true, registered: true },
  ].flatMap((connected) =>
    sequences<Step>(
      [
        ...ANSWERS,
        'with files only',
        'connects',
        'the token runs out',
        'reads',
      ],
      4,
    )
      .filter(
        (steps) =>
          steps.includes('the server names another address') &&
          !connectsWhileWrong(steps),
      )
      .map((steps) => ({
        start: 'with a discovered token address' as const,
        ...connected,
        steps,
      })),
  ),
  // Another server names the address, one they agreed to only if they connect anew.
  ...[
    { before: false, registered: false },
    { before: true, registered: false },
    { before: true, registered: true },
  ].flatMap((connected) =>
    sequences<Step>(
      [
        'with an address that the files server names',
        'with a discovered token address',
        'connects',
        'the token runs out',
        'sends',
      ],
      3,
    )
      .filter((steps) =>
        steps.includes('with an address that the files server names'),
      )
      .map((steps) => ({
        start: 'with a discovered token address' as const,
        ...connected,
        steps,
      })),
  ),
];

const labelOf = ({ start, before, registered, steps }: History): string =>
  [
    `${start}${before ? ', connected by the server before' : ''}${registered ? ', which registered Spotlight' : ''}`,
    ...steps,
  ].join('; ');

const at = (label: string) => ({
  enumerated: HISTORIES.findIndex((each) => labelOf(each) === label),
});

oracleProperty({
  id: 'connection-token-hosts',
  law: {
    statement:
      'A token of a person reaches only the servers they agreed to when they connected last, and only while the integration names them. The refresh token reaches only the token address they agreed to. Where a server before did not store the address, it reaches the one that a server they agreed to names itself, and none that another server names or that is written out. A server they agreed to goes on as before, also after it was away. For any other server nothing is sent, and the person is asked, with the host named, or with the full address of a token on a server they know. Where a server they agreed to names another token address itself, nothing goes there: the address they agreed to goes on, and they are asked to connect again only where it cannot. What an earlier server stored without an agreement counts as agreed to what the integration named before its first change.',
    authority:
      "integrations.token-hosts.spec.ts: 'sends the token of a person only to the hosts they connected for' and 'sends the refresh token of a person only where they connected, also when nobody makes a call'; integrations.connection-refresh.spec.ts: 'is refreshed at the address that was agreed to, and never at the new one' and 'keeps a connection that the agreed address refuses while its token is good, and refreshes it once the server answers as before'; connection-choice.spec.ts: 'asks the person to connect again for a server they did not agree to, and for no other one' and 'goes on after the token address changed until the token is over, and then asks'; agreed-destinations.service.ts: 'What is decided once stays, whatever the definition becomes'.",
    limits:
      'Up to three steps from each start, or four where the integration first changes or where a server names another address for a while, with one person, two servers and one token address each. That the server for files names the address of a token itself comes only after the server at api.example.com did, in up to three steps. The change of a definition is the call that decides older connections, and then the new definition, without the handlers around them. Redirects, the variable with the token, reading API specs, MCP servers, the account of a team and the addresses that a client of the deployment serves are in the specs of the integrations.',
  },
  owns: [
    'src/contexts/integrations/domain/value-objects/token-destinations.vo.ts#TokenDestinations.agreedInsteadOf',
    'src/contexts/integrations/domain/value-objects/token-destinations.vo.ts#TokenDestinations.allow',
    'src/contexts/integrations/domain/value-objects/token-destinations.vo.ts#TokenDestinations.allowRefreshAt',
    'src/contexts/integrations/domain/aggregates/integration-connection.aggregate.ts#IntegrationConnection.hostNotAgreed',
    'src/contexts/integrations/domain/services/connection-choice.ts#ConnectionChoice.usable',
    'src/contexts/integrations/application/services/agreed-destinations.service.ts#AgreedDestinations.settled',
    'src/contexts/integrations/application/services/agreed-destinations.service.ts#AgreedDestinations.settleBeforeChangeOf',
  ],
  histories: HISTORIES,
  label: labelOf,
  resolve: (history: History) => history,
  model: owed,
  driver: noting(async ({ start, before, registered, steps }, observe) => {
    const world = settingUp(start, registered);
    await world.connect();

    if (before) {
      await world.forgetAgreement();
    }

    const told: Told[] = [];

    for (const step of steps) {
      let asked: string | null = null;
      world.service.sent = [];

      if (isNamed(step)) {
        await world.change(step);
      } else if (step === 'deleted') {
        await world.change(null);
      } else if (step === 'the server names another address') {
        world.answersWrongly(true);
      } else if (step === 'the server answers as before') {
        world.answersWrongly(false);
      } else if (step === 'connects') {
        await world.connect();
      } else if (step === 'the token runs out') {
        await world.runOut();
      } else {
        asked = await world.call(step === 'reads' ? 'read' : 'send');
      }

      told.push({ sent: world.service.sent, asked });
    }

    observe('told', told);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'told',
      'only where they agreed',
      seen(observations, 'told'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'one wrong answer of the server ends the connection',
      law: 'only where they agreed',
      history: at(
        'with a discovered token address; the server names another address; the token runs out; the server answers as before; reads',
      ),
      corrupt: saying('told', [
        NOTHING,
        NOTHING,
        NOTHING,
        { sent: [], asked: 'refresh-failed' },
      ]),
    },
    {
      name: 'the refresh token goes to the address of a wrong answer',
      law: 'only where they agreed',
      history: at(
        'with a discovered token address; the server names another address; the token runs out',
      ),
      corrupt: saying('told', [
        NOTHING,
        { sent: [`refresh token to ${ODD}`], asked: null },
      ]),
    },
    {
      name: 'the token goes to a server the person did not agree to',
      law: 'only where they agreed',
      history: at('plain; with files; sends'),
      corrupt: saying('told', [
        NOTHING,
        { sent: [`access token to ${FILES}/call`], asked: null },
      ]),
    },
    {
      name: 'the refresh token goes to another address',
      law: 'only where they agreed',
      history: at(
        'plain, connected by the server before; with another token address; the token runs out',
      ),
      corrupt: saying('told', [
        NOTHING,
        { sent: [`refresh token to ${FILES}/token`], asked: null },
      ]),
    },
    {
      name: 'the refresh token goes to an address that is written out, where none was known',
      law: 'only where they agreed',
      history: at(
        'with a discovered token address, connected by the server before; plain; the token runs out',
      ),
      corrupt: saying('told', [
        NOTHING,
        { sent: [`refresh token to ${API}/token`], asked: null },
      ]),
    },
    {
      name: 'the person is asked for a server they agreed to',
      law: 'only where they agreed',
      history: at('plain; reads'),
      corrupt: saying('told', [{ sent: [], asked: 'api.example.com' }]),
    },
  ],
});
