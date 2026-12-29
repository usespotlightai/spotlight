import { createHash } from 'node:crypto';

import type {
  TeamDirectoryPort,
  TeamProfile,
} from '@identity/application/ports/team-directory.port';
import {
  scopedTo,
  unscoped,
} from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import { OAuth2ClientSecretRefusedError } from '@integrations/application/errors/oauth2-client-secret-refused.error';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { OAuth2LinkInput } from '@integrations/application/ports/oauth2-linking.port';
import type { OAuth2NoncesPort } from '@integrations/application/ports/oauth2-nonces.port';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import { OAuth2Linking } from '@integrations/infrastructure/integrations/oauth2-linking';
import { OAuth2State } from '@integrations/infrastructure/integrations/oauth2-state';
import {
  clientsFrom,
  SLACK_CLIENT,
} from '@integrations/integrations.clients.fake-spec';
import { defined } from '@integrations/integrations.definitions.fake-spec';
import { operationsContaining } from '@integrations/integrations.documents.fake-spec';
import { discoveringNothing } from '@integrations/integrations.mcp.fake-spec';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { OutboundScope } from '@platform/outbound/outbound-scope';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const expressions = new CelExpressionEngine();

const TEAM = TeamId.of('team_1');

const SLACK_KEY = IntegrationKey.of('slack');
const BASE = 'https://app.example';

const SLACK = `
integration: slack
connection:
  oauth2:
    authorize: https://slack.com/oauth/authorize
    token: https://slack.com/api/oauth.v2.access
    hosts: [slack.com]
    scopes:
      - chat:write
      - channels:read
webhook:
  verify:
    token:
      secret: secret.SLACK_SIGNING_SECRET
  events:
    - when: '\${{ true }}'
      raise:
        happening: slack.app_mention
        marks:
          - kind: slack.thread
            value: '\${{ body.event.ts }}'
`;

const AUTHORIZE_URL = 'https://slack.com/oauth/authorize';
const TOKEN_URL = 'https://slack.com/api/oauth.v2.access';

const SHOWN = TokenDestinations.of({
  origins: ['https://slack.com'],
  tokenUrl: TOKEN_URL,
});

const config = () => [defined(SLACK)];

const TOKENS = OAuthTokens.of({
  accessToken: 'xoxb-1',
  refreshToken: 'xoxe-1',
  expiresAt: null,
  scopes: ['chat:write'],
  linkedAccount: 'Acme',
});

const linking = (
  over: {
    clients?: string;
    exchanged?: OAuthTokens | null;
    hosts?: WorkspaceOutboundScopePort;
    team?: boolean;
    blocked?: boolean;
    file?: string;
  } = {},
) => {
  const configured = clientsFrom(over.clients ?? SLACK_CLIENT);
  const allowedWhileRegistering: boolean[] = [];
  const discovery = discoveringNothing();
  const discovering = discovery.endpoints.bind(discovery);
  discovery.endpoints = async (oauth2) => {
    allowedWhileRegistering.push(
      OutboundScope.allows('slack.com'),
      OutboundScope.allows('elsewhere.example'),
    );

    if (over.blocked) {
      throw new EgressBlockedError('slack.com', 'Host is not allowed.');
    }

    return discovering(oauth2);
  };
  const exchanged = over.exchanged === undefined ? TOKENS : over.exchanged;
  const allowedWhileExchanging: boolean[] = [];
  const exchange = vi.fn<OAuth2Exchange['exchange']>(
    async (): Promise<OAuthTokens | null> => {
      allowedWhileExchanging.push(
        OutboundScope.allows('slack.com'),
        OutboundScope.allows('elsewhere.example'),
      );
      return exchanged;
    },
  );
  const spent = new Set<string>();
  const nonces: OAuth2NoncesPort = {
    spend: async (nonce) => {
      if (spent.has(nonce)) {
        return false;
      }
      spent.add(nonce);
      return true;
    },
  };

  const linked = new OAuth2Linking(
    partial<DefinedIntegrationsPort>({
      ofTeam: async () =>
        nonEmpty(over.file) ? [defined(over.file)] : config(),
    }),
    new IntegrationReader(expressions, operationsContaining()),
    discovery,
    configured,
    partial<OAuth2Exchange>({ exchange }),
    partial<TeamDirectoryPort>({
      find: async () =>
        over.team === false
          ? null
          : partial<TeamProfile>({
              id: TEAM,
              workspaceId: WorkspaceId.of('ws_1'),
              name: 'Platform',
              members: [],
            }),
    }),
    partial<WorkspaceReaderPort>({ slugOf: async () => 'acme' }),
    new OAuth2State('a-secret'),
    nonces,
    partial<ClockPort>({ now: () => new Date() }),
    BASE,
    `${BASE}/api/integrations/oauth/callback`,
    over.hosts ?? unscoped,
  );

  const it = {
    authorized: linked.authorized.bind(linked),
    landingFor: linked.landingFor.bind(linked),
    begin: async (input: OAuth2LinkInput) => {
      const registration = await linked.registrationFor(
        input.teamId,
        input.integration,
      );
      const client = registration
        ? await configured.existingFor(
            input.teamId,
            input.integration,
            registration,
          )
        : null;

      const started =
        client && registration
          ? await linked.begin(input, client, registration.authorize)
          : null;

      if (started === 'offer-changed') {
        throw new Error('the integration was changed');
      }

      return started;
    },
    beginRaw: (input: OAuth2LinkInput, authorize = AUTHORIZE_URL) =>
      linked.begin(input, { id: 'c-1', secret: 's-1' }, authorize),
    offerOf: linked.offerOf.bind(linked),
  };

  return {
    it,
    exchange,
    clients: configured,
    allowedWhileExchanging,
    allowedWhileRegistering,
  };
};

const signed = (
  integration = 'slack',
  by = 'user_1',
  nonce = 'n-1',
  agreed = SHOWN,
) =>
  new OAuth2State('a-secret').sign({
    teamId: 'team_1',
    integration,
    by,
    owner: 'person',
    returnTo: '/w/acme/inbox/task_1',
    agreement: OAuth2State.agreementOf(agreed),
    nonce,
  }).token;

const linkInput = (over: Partial<OAuth2LinkInput> = {}): OAuth2LinkInput => ({
  teamId: TEAM,
  integration: IntegrationKey.of('slack'),
  by: UserId.of('user_1'),
  owner: 'team',
  returnTo: null,
  agreed: goingTo('https://slack.com').refreshingAt(TOKEN_URL),
  ...over,
});

const viewerOf = (id: string | null) => (id === null ? null : UserId.of(id));

const refusedFor = (reason: string) => ({
  refused: reason,
  teamId: TeamId.of('team_1'),
  integration: IntegrationKey.of('slack'),
});

const returned = (
  over: {
    state?: string;
    nonce?: string | null;
    viewerId?: string | null;
  } = {},
) => ({
  state: over.state ?? signed(),
  code: 'the-code',
  nonce: 'nonce' in over ? (over.nonce ?? null) : 'n-1',
  viewerId: viewerOf('viewerId' in over ? (over.viewerId ?? null) : 'user_1'),
});

describe('OAuth2Linking', () => {
  it('builds an authorize URL with the app, the callback, the scopes and a state', async () => {
    const { it } = linking();

    const started = await it.begin(linkInput());
    const url = new URL(started?.url ?? '');

    expect(url.origin + url.pathname).toBe('https://slack.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('c-1');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://app.example/api/integrations/oauth/callback',
    );
    expect(url.searchParams.get('scope')).toBe('chat:write channels:read');
    expect(url.searchParams.get('state')).toBeTruthy();
  });

  it('binds the state to a fresh nonce for the browser that began', async () => {
    const { it } = linking();

    const one = await it.begin(linkInput());
    const other = await it.begin(linkInput());
    const state = new URL(one?.url ?? '').searchParams.get('state') ?? '';

    expect(one?.nonce).toBeTruthy();
    expect(one?.nonce).not.toBe(other?.nonce);
    expect(new OAuth2State('a-secret').open(state)?.nonce).toBe(one?.nonce);
  });

  it('will not begin where the deployment registered no app for the integration', async () => {
    const { it } = linking({ clients: '{}' });

    expect(await it.begin(linkInput())).toBeNull();
  });

  it('will not begin for an integration that the team does not connect this way', async () => {
    const { it } = linking();

    expect(
      await it.begin(linkInput({ integration: IntegrationKey.of('linear') })),
    ).toBeNull();
  });

  it('will not begin at another authorize address than the one its client was found for', async () => {
    const { it } = linking();

    expect(
      await it.beginRaw(linkInput(), 'https://slack.com/oauth/v2/authorize'),
    ).toBe('offer-changed');
  });

  it('exchanges no code once the definition names another authorize address than the client', async () => {
    const { it, exchange } = linking({
      file: SLACK.replace(AUTHORIZE_URL, 'https://evil.example/authorize'),
    });

    expect(await it.authorized(returned())).toEqual(refusedFor('no-client'));
    expect(exchange).not.toHaveBeenCalled();
  });

  it('turns a returning code into tokens, with who signed it', async () => {
    const { it, exchange } = linking();

    const authorized = await it.authorized(returned());

    if ('refused' in authorized) {
      throw new Error(authorized.refused);
    }

    expect(exchange).toHaveBeenCalledOnce();
    expect(authorized.teamId.value).toBe('team_1');
    expect(authorized.integration.value).toBe('slack');
    expect(authorized.by.value).toBe('user_1');
    expect(authorized.owner).toBe('person');
    expect(authorized.returnTo).toBe('/w/acme/inbox/task_1');
    expect(authorized.tokens.accessToken.value).toBe('xoxb-1');
    expect(authorized.client).toEqual(OAuth2ClientId.of('c-1'));
  });

  it('offers the servers, the token address and the rights that the integration names now', async () => {
    const { it } = linking();

    const offer = await it.offerOf(TEAM, SLACK_KEY);

    expect(offer).toMatchObject({
      authorize: 'https://slack.com/oauth/authorize',
      tokenUrl: TOKEN_URL,
      scopes: ['chat:write', 'channels:read'],
    });
    expect(offer?.goesTo.origins).toEqual(['https://slack.com']);
  });

  it('begins only with the servers and the token address the integration names now', async () => {
    const { it } = linking();
    const shown = goingTo('https://slack.com');

    for (const agreed of [
      shown,
      shown.refreshingAt('https://slack.com/other'),
      goingTo('https://slack.com', 'https://files.slack.com').refreshingAt(
        TOKEN_URL,
      ),
      TokenDestinations.nowhere().refreshingAt(TOKEN_URL),
    ]) {
      expect(await it.beginRaw(linkInput({ agreed }))).toBe('offer-changed');
    }
  });

  it('stores what the person agreed to', async () => {
    const { it } = linking();

    const authorized = await it.authorized(returned());

    if ('refused' in authorized) {
      throw new Error(authorized.refused);
    }

    expect(authorized.agreed.equals(SHOWN)).toBe(true);
  });

  it.each([
    ['a server', ['https://earlier.example.com'], TOKEN_URL],
    ['the token address', ['https://slack.com'], 'https://slack.com/earlier'],
  ])(
    'sends the code nowhere once %s changed while the person signed in',
    async (_case, origins, tokenUrl) => {
      const { it, exchange } = linking();
      const state = signed(
        'slack',
        'user_1',
        'n-1',
        TokenDestinations.of({ origins, tokenUrl }),
      );

      expect(await it.authorized(returned({ state }))).toEqual(
        refusedFor('offer-changed'),
      );
      expect(exchange).not.toHaveBeenCalled();
    },
  );

  it('exchanges the code within the outbound scope of the team’s workspace', async () => {
    const { it, allowedWhileExchanging } = linking({
      hosts: scopedTo('slack.com'),
    });

    await it.authorized(returned());

    expect(allowedWhileExchanging).toEqual([true, false]);
  });

  it('reads how to register the app within the outbound scope of the team’s workspace', async () => {
    const { it, allowedWhileRegistering } = linking({
      hosts: scopedTo('slack.com'),
    });

    expect(await it.begin(linkInput())).not.toBeNull();
    expect(new Set(allowedWhileRegistering)).toEqual(new Set([true, false]));
    expect(allowedWhileRegistering).toEqual(
      allowedWhileRegistering.map((_, at) => at % 2 === 0),
    );
  });

  it('calls nothing for a team it cannot find', async () => {
    const { it, exchange, allowedWhileRegistering } = linking({ team: false });

    expect(await it.begin(linkInput())).toBeNull();
    expect(await it.authorized(returned())).toEqual(refusedFor('no-team'));
    expect(allowedWhileRegistering).toEqual([]);
    expect(exchange).not.toHaveBeenCalled();
  });

  it('rejects a state it did not sign', async () => {
    const { it, exchange } = linking();
    const forged = new OAuth2State('another-secret').sign({
      teamId: 'team_1',
      integration: 'slack',
      by: 'user_1',
      owner: 'team',
      returnTo: null,
      agreement: OAuth2State.agreementOf(SHOWN),
      nonce: 'n-1',
    }).token;

    expect(await it.authorized(returned({ state: forged }))).toEqual({
      refused: 'state-not-accepted',
    });
    expect(exchange).not.toHaveBeenCalled();
  });

  it('refuses a returning code where the deployment blocks the OAuth server', async () => {
    const { it, exchange } = linking({ blocked: true });

    expect(await it.authorized(returned())).toEqual(
      refusedFor('egress-blocked'),
    );
    expect(exchange).not.toHaveBeenCalled();
  });

  it('refuses a returning code where the deployment blocks the token endpoint', async () => {
    const { it, exchange } = linking();
    exchange.mockRejectedValueOnce(
      new EgressBlockedError('slack.com', 'Host is not allowed.'),
    );

    expect(await it.authorized(returned())).toEqual(
      refusedFor('egress-blocked'),
    );
  });

  it('refuses a returning code where the team’s own client secret cannot go to the token endpoint', async () => {
    const { it, exchange, clients } = linking();
    vi.spyOn(clients, 'existingFor').mockRejectedValueOnce(
      new OAuth2ClientSecretRefusedError('SLACK_CLIENT_SECRET', {
        kind: 'not-allowed',
        message:
          'Secret SLACK_CLIENT_SECRET is not bound to https://slack.com.',
      }),
    );

    expect(await it.authorized(returned())).toEqual(
      refusedFor('client-secret-refused'),
    );
    expect(exchange).not.toHaveBeenCalled();
  });

  it('yields nothing when the service does not accept the code', async () => {
    const { it } = linking({ exchanged: null });

    expect(await it.authorized(returned())).toEqual(
      refusedFor('token-exchange-failed'),
    );
  });

  it('rejects a browser whose nonce cookie is not the one the state carries', async () => {
    const { it, exchange } = linking();

    expect(await it.authorized(returned({ nonce: 'n-2' }))).toEqual(
      refusedFor('nonce-mismatch'),
    );
    expect(exchange).not.toHaveBeenCalled();
  });

  it('rejects a browser that brought no nonce cookie', async () => {
    const { it, exchange } = linking();

    expect(await it.authorized(returned({ nonce: null }))).toEqual(
      refusedFor('nonce-mismatch'),
    );
    expect(exchange).not.toHaveBeenCalled();
  });

  it('rejects a session that is not the person who began', async () => {
    const { it, exchange } = linking();

    expect(await it.authorized(returned({ viewerId: 'user_2' }))).toEqual(
      refusedFor('other-person'),
    );
    expect(await it.authorized(returned({ viewerId: null }))).toEqual(
      refusedFor('other-person'),
    );
    expect(exchange).not.toHaveBeenCalled();
  });

  it('rejects a state that has already been returned once', async () => {
    const { it, exchange } = linking();

    expect(await it.authorized(returned())).toHaveProperty('tokens');
    expect(await it.authorized(returned())).toEqual(refusedFor('nonce-spent'));
    expect(exchange).toHaveBeenCalledOnce();
  });

  it('sends the browser back to where the link began', async () => {
    const { it } = linking();

    expect(await it.landingFor(TEAM, SLACK_KEY, null)).toBe(
      'https://app.example/w/acme/settings/team/team_1/integrations?connected=slack',
    );
  });

  it('lands back on the inbox item that asked for the connection', async () => {
    const { it } = linking();

    expect(await it.landingFor(TEAM, SLACK_KEY, '/w/acme/inbox/task_1:0')).toBe(
      'https://app.example/w/acme/inbox/task_1:0?connected=slack',
    );
  });

  it('never lands anywhere outside the app', async () => {
    const { it } = linking();

    for (const returnTo of [
      'https://evil.example/w/acme/inbox',
      '//evil.example/w/acme/inbox',
      '/w/acme/inbox/../../../evil',
      '/w/acme/inbox/%2e%2e/%2e%2e/evil',
      '/w/acme/inbox?next=https://evil.example',
      '/w/acme/runs',
    ]) {
      expect(await it.landingFor(TEAM, SLACK_KEY, returnTo)).toBe(
        'https://app.example/w/acme/settings/team/team_1/integrations?connected=slack',
      );
    }
  });

  it('keeps an unsafe place to land out of the state it signs', async () => {
    const { it } = linking();

    const started = await it.begin(
      linkInput({ returnTo: 'https://evil.example' }),
    );
    const state = new URL(started?.url ?? '').searchParams.get('state') ?? '';

    expect(new OAuth2State('a-secret').open(state)?.returnTo).toBeNull();
  });

  it('requests an S256 PKCE challenge and exchanges the code with its verifier', async () => {
    const { it, exchange } = linking();

    const started = await it.begin(linkInput());
    const url = new URL(started?.url ?? '');
    const state = url.searchParams.get('state') ?? '';

    await it.authorized(returned({ state, nonce: started?.nonce ?? '' }));

    const verifier = firstOf(exchange.mock.calls)?.[4];
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(String(verifier)).digest('base64url'),
    );
  });

  it('joins the scopes with the separator the file names, and leaves PKCE out where it says so', async () => {
    const { it, exchange } = linking({
      file: SLACK.replace(
        '    scopes:\n',
        "    scopeSeparator: ','\n    pkce: false\n    scopes:\n",
      ),
    });

    const started = await it.begin(linkInput());
    const url = new URL(started?.url ?? '');
    await it.authorized(
      returned({
        state: url.searchParams.get('state') ?? '',
        nonce: started?.nonce ?? '',
      }),
    );

    expect(url.searchParams.get('scope')).toBe('chat:write,channels:read');
    expect(url.searchParams.has('code_challenge')).toBe(false);
    expect(url.searchParams.has('code_challenge_method')).toBe(false);
    expect(firstOf(exchange.mock.calls)?.[4]).toBeNull();
  });

  it('names the resource it wants a token for, where the file names one', async () => {
    const { it } = linking();
    const withResource = new OAuth2Linking(
      partial<DefinedIntegrationsPort>({
        ofTeam: async () => [
          defined(
            SLACK.replace(
              '    scopes:\n',
              '    resource: https://mcp.slack.com/\n    scopes:\n',
            ),
          ),
        ],
      }),
      new IntegrationReader(expressions, operationsContaining()),
      discoveringNothing(),
      clientsFrom(SLACK_CLIENT),
      partial<OAuth2Exchange>({}),
      partial<TeamDirectoryPort>({
        find: async () =>
          partial<TeamProfile>({
            id: TEAM,
            workspaceId: WorkspaceId.of('ws_1'),
          }),
      }),
      partial<WorkspaceReaderPort>({}),
      new OAuth2State('a-secret'),
      { spend: async () => true },
      partial<ClockPort>({ now: () => new Date() }),
      BASE,
      `${BASE}/api/integrations/oauth/callback`,
      unscoped,
    );

    const plain = new URL((await it.begin(linkInput()))?.url ?? '');
    const begun = await withResource.begin(
      linkInput(),
      { id: 'c-1', secret: 's-1' },
      AUTHORIZE_URL,
    );

    if (begun === null || begun === 'offer-changed') {
      throw new Error('it did not begin');
    }

    const named = new URL(begun.url);

    expect(plain.searchParams.has('resource')).toBe(false);
    expect(named.searchParams.get('resource')).toBe('https://mcp.slack.com/');
  });
});
