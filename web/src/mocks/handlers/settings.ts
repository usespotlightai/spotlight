import { HttpResponse, type JsonBodyType, type RequestHandler } from 'msw';

import type {
  ConnectGitHubRequestDto,
  ConnectIntegrationRequestDto,
  ConnectionOfferResponseDto,
  CreateRunnerPoolData,
  CreateWorkspaceRequestDto,
  CreateWorkspaceTokenData,
  IntegrationViewResponseDto,
  OnboardingResponseDto,
  SetModelKeyRequestDto,
  SetToolRuleRequestDto,
} from '@/lib/api';
import { daysAgo } from '@/mocks/clock';
import { api, json, noContent, notFound, problem } from '@/mocks/http';
import { scenario } from '@/mocks/scenario';
import { world } from '@/mocks/world';
import {
  HARNESSES,
  INSTALL_URL,
  REPOSITORIES,
  SIGNED_IN,
  settingsWorld,
  type TeamConnections,
  toolRules,
  WORKSPACE_ID,
  workspaceToken,
} from '@/mocks/world/settings';
import { newRunnerPool } from '@/mocks/world/settings-runners';

const SECRET = 'q3Vd0n8yXbT2c4kPzR7mW1sLhA9eJ5gUfN6oYiC0xEw';

const created = <T extends JsonBodyType>(
  body: T,
  header: string,
): HttpResponse<T> =>
  HttpResponse.json(body, {
    status: 201,
    headers: { [header]: SECRET },
  });

const ofWorkspace = (slug: unknown) => slug === world().workspace.slug;

const ofWorkspaceId = (id: unknown) => id === WORKSPACE_ID;

const isTeam = (teamId: string) =>
  world().workspace.teams.some((team) => team.id === teamId);

const teamName = (teamId: string) =>
  world().workspace.teams.find((team) => team.id === teamId)?.name ?? '';

const connectionsOf = (teamId: string): TeamConnections => {
  const store = settingsWorld().connections;
  store[teamId] ??= { mine: [], people: [] };
  return store[teamId];
};

const configured = (teamId: string): IntegrationViewResponseDto[] =>
  settingsWorld().integrations[teamId] ?? [];

const offerOf = (
  { integration, name, newHosts }: IntegrationViewResponseDto,
  owner: ConnectionOfferResponseDto['owner'],
): ConnectionOfferResponseDto => ({
  integration,
  name,
  owner,
  changedBy: SIGNED_IN.name,
  changedAt: daysAgo(3),
  servers: [
    { origin: `https://api.${integration}.example`, added: false },
    ...newHosts.map((host) => ({ origin: `https://${host}`, added: true })),
  ],
  authorizeUrl: `https://${integration}.example/oauth/authorize`,
  tokenUrl: `https://api.${integration}.example/oauth/token`,
  tokenUrlAdded: false,
  scopes: ['read', 'write'],
});

const MODEL_KEY_SECRETS = {
  'api.anthropic.com': 'ANTHROPIC_API_KEY',
  'api.openai.com': 'OPENAI_API_KEY',
};

const holdsKeyFor = (host: keyof typeof MODEL_KEY_SECRETS): boolean =>
  settingsWorld().secrets.some(({ name }) => name === MODEL_KEY_SECRETS[host]);

const onboarding = (teamId: string): OnboardingResponseDto => ({
  provisioning: settingsWorld().settingUp.includes(teamId) ? 'pending' : 'done',
  steps: [
    {
      key: 'github',
      title: 'Install the GitHub App',
      description:
        'So Spotlight can read your repositories and open pull requests.',
      done: settingsWorld().gitHubConnected,
    },
    {
      key: 'harness',
      ...(settingsWorld().customPages.some((page) => page.platformPool)
        ? {
            title: 'Choose where agents run',
            description: 'In the cloud, on your own hosts, or both.',
          }
        : {
            title: 'Connect a host',
            description:
              'A runner with an agent harness installed, such as Claude Code.',
          }),
      done:
        settingsWorld().platformPoolOn ||
        settingsWorld().fleet.runners.some(
          (runner) => runner.harnesses.length > 0,
        ),
    },
    ...(settingsWorld().platformPoolOn
      ? [
          {
            key: 'model-key' as const,
            title: 'Add a model key',
            description:
              !holdsKeyFor('api.anthropic.com') && holdsKeyFor('api.openai.com')
                ? 'Your OpenAI key is saved, but Claude Code, the default, needs a key from Anthropic.'
                : 'Claude Code, the default, needs a key from Anthropic.',
            done: holdsKeyFor('api.anthropic.com'),
          },
        ]
      : []),
    {
      key: 'configuration',
      title: 'Set up configuration as code',
      description:
        'Your own agent drafts the Terraform from your team’s code and opens a pull request.',
      done: settingsWorld().terraformApplied,
    },
  ],
});

const linkedAccountOf = (integration: string) =>
  integration === 'sentry' ? 'sam.rivera@acme.dev' : '@sam';

const resourceHandlers = [
  api.get('/v1/resources/teams/:id', ({ params }) => {
    const teamId = String(params.id);
    if (!isTeam(teamId)) {
      return notFound();
    }

    const key = teamName(teamId).toLowerCase();
    return json({
      id: teamId,
      version: 1,
      address: key,
      warnings: [],
      workspaceId: WORKSPACE_ID,
      key,
      name: teamName(teamId),
    });
  }),

  api.post<{ name: string; slug: string }>(
    '/v1/resources/workspaces',
    async ({ request }) => {
      const { name, slug } = await request.json();
      if (ofWorkspace(slug)) {
        return problem(409, `Sorry, the address ${slug} is taken.`);
      }

      return json(
        {
          id: `workspace_${slug}`,
          version: 1,
          address: slug,
          warnings: [],
          name,
          slug,
        },
        201,
      );
    },
  ),

  api.get('/v1/resources/workspaces/:workspaceId/runner-pools', ({ params }) =>
    ofWorkspaceId(params.workspaceId)
      ? json({ items: settingsWorld().pools })
      : notFound(),
  ),

  api.post<CreateRunnerPoolData['body']>(
    '/v1/resources/workspaces/:workspaceId/runner-pools',
    async ({ params, request }) => {
      if (!ofWorkspaceId(params.workspaceId)) {
        return notFound();
      }

      const { key } = await request.json();
      const pools = settingsWorld().pools;
      if (pools.some((each) => each.key === key)) {
        return problem(409, `Sorry, pool ${key} already exists.`);
      }

      const pool = newRunnerPool(key);
      pools.push(pool);
      return created(pool, 'Spotlight-Pool-Token');
    },
  ),

  api.get('/v1/resources/workspaces/:workspaceId/tokens', ({ params }) =>
    ofWorkspaceId(params.workspaceId)
      ? json({ items: settingsWorld().tokens })
      : notFound(),
  ),

  api.get('/workspaces/:slug/oidc-trusts', ({ params }) =>
    ofWorkspace(params.slug) && scenario().account !== 'member'
      ? json(settingsWorld().oidcTrusts)
      : notFound(),
  ),

  api.get('/workspaces/:slug/secrets', ({ params }) =>
    ofWorkspace(params.slug)
      ? json(
          settingsWorld().secrets.map((secret) => ({
            ...secret,
            settable: secret.settable && scenario().account !== 'member',
          })),
        )
      : notFound(),
  ),

  api.put('/workspaces/:slug/secrets/:name/value', ({ params }) => {
    const secret = settingsWorld().secrets.find(
      (each) => each.name === params.name,
    );

    if (!ofWorkspace(params.slug) || !secret) {
      return notFound();
    }
    if (!secret.settable) {
      return problem(409, `Terraform sets the value of secret ${secret.name}.`);
    }

    secret.valueOrigin = 'spotlight';
    secret.valueSetAt = daysAgo(0);
    return noContent();
  }),

  api.put<SetModelKeyRequestDto>(
    '/workspaces/:slug/model-key',
    async ({ params, request }) => {
      if (!ofWorkspace(params.slug)) {
        return notFound();
      }

      const { key } = await request.json();

      if (key.includes('refused')) {
        return problem(422, 'Anthropic does not accept this key.');
      }

      const host = key.startsWith('sk-ant-')
        ? 'api.anthropic.com'
        : 'api.openai.com';

      settingsWorld().secrets.push({
        name: MODEL_KEY_SECRETS[host],
        hosts: [host],
        sandbox: 'stand-in',
        valueOrigin: 'spotlight',
        valueSetAt: daysAgo(0),
        settable: true,
        reach: { usedByRuns: true, deliverable: true },
      });
      return noContent();
    },
  ),

  api.post<CreateWorkspaceTokenData['body']>(
    '/v1/resources/workspaces/:workspaceId/tokens',
    async ({ params, request }) => {
      if (!ofWorkspaceId(params.workspaceId)) {
        return notFound();
      }

      const spec = await request.json();
      const tokens = settingsWorld().tokens;
      if (tokens.some((each) => each.name === spec.name)) {
        return problem(409, `Sorry, token ${spec.name} already exists.`);
      }

      const token = workspaceToken(spec.name, {
        description: spec.description ?? '',
        scopes: spec.scopes,
        expiresAt: spec.expiresAt ?? null,
      });
      tokens.unshift(token);
      return created(token, 'Spotlight-Workspace-Token');
    },
  ),

  api.delete('/v1/resources/tokens/:id', ({ params }) => {
    const store = settingsWorld();
    if (!store.tokens.some((each) => each.id === params.id)) {
      return notFound();
    }

    store.tokens = store.tokens.filter((each) => each.id !== params.id);
    return noContent();
  }),
];

const teamHandlers = [
  api.get('/teams/:teamId/configuration', ({ params }) =>
    isTeam(String(params.teamId))
      ? json({ integrations: configured(String(params.teamId)) })
      : notFound(),
  ),

  api.get('/teams/:teamId/configuration/onboarding', ({ params }) =>
    isTeam(String(params.teamId))
      ? json(onboarding(String(params.teamId)))
      : notFound(),
  ),

  api.get('/teams/:teamId/connections', ({ params }) =>
    isTeam(String(params.teamId))
      ? json(connectionsOf(String(params.teamId)))
      : notFound(),
  ),

  api.get(
    '/teams/:teamId/integrations/:integration/connect',
    ({ params, request }) => {
      const integration = configured(String(params.teamId)).find(
        (each) => each.integration === params.integration,
      );

      return integration
        ? json(
            offerOf(
              integration,
              new URL(request.url).searchParams.get('actsAs') === 'requester'
                ? 'person'
                : 'team',
            ),
          )
        : notFound();
    },
  ),

  api.post<ConnectIntegrationRequestDto>(
    '/teams/:teamId/integrations/:integration/connect',
    async ({ params, request }) => {
      const teamId = String(params.teamId);
      const integrationKey = String(params.integration);
      const integration = settingsWorld().integrations[teamId]?.find(
        (each) => each.integration === integrationKey,
      );
      if (!integration) {
        return notFound();
      }

      const body: ConnectIntegrationRequestDto = await request
        .json()
        .catch(() => ({}));
      const connections = connectionsOf(teamId);
      if (body.actsAs === 'requester') {
        const linkedAccount = linkedAccountOf(integrationKey);
        connections.mine = [
          ...connections.mine.filter(
            (each) => each.integration !== integrationKey,
          ),
          {
            integration: integrationKey,
            linkedAccount,
            connectedAt: daysAgo(0),
            newHosts: [],
            tools: toolRules(integrationKey),
          },
        ];
        connections.people = [
          ...connections.people.filter(
            (each) =>
              each.integration !== integrationKey ||
              each.personId !== SIGNED_IN.id,
          ),
          {
            integration: integrationKey,
            linkedAccount,
            connectedAt: daysAgo(0),
            personId: SIGNED_IN.id,
            name: SIGNED_IN.name,
          },
        ];
      } else {
        integration.connectionStatus = 'connected';
        integration.connectionProblem = null;
        integration.newHosts = [];
        integration.linkedAccount = 'Acme';
      }

      return json({ url: globalThis.location.href });
    },
  ),

  api.delete(
    '/teams/:teamId/integrations/:integration/connections/mine',
    ({ params }) => {
      const connections = connectionsOf(String(params.teamId));
      const integrationKey = String(params.integration);
      if (
        !connections.mine.some((each) => each.integration === integrationKey)
      ) {
        return notFound();
      }

      connections.mine = connections.mine.filter(
        (each) => each.integration !== integrationKey,
      );
      connections.people = connections.people.filter(
        (each) =>
          each.integration !== integrationKey || each.personId !== SIGNED_IN.id,
      );
      return noContent();
    },
  ),

  api.put<SetToolRuleRequestDto>(
    '/teams/:teamId/integrations/:integration/connections/mine/tools/:tool',
    async ({ params, request }) => {
      const mine = connectionsOf(String(params.teamId)).mine.find(
        (each) => each.integration === params.integration,
      );
      if (!mine) {
        return notFound();
      }

      const { rule } = await request.json();
      const tool = String(params.tool);
      mine.tools = [
        ...mine.tools.filter((each) => each.tool !== tool),
        { tool, rule },
      ];
      return noContent();
    },
  ),

  api.get('/teams/:teamId/skills', ({ params }) =>
    isTeam(String(params.teamId))
      ? json({ skills: settingsWorld().skills[String(params.teamId)] ?? [] })
      : notFound(),
  ),
];

const workspaceHandlers = [
  api.get('/custom-settings-pages', () =>
    json({ pages: settingsWorld().customPages }),
  ),
  api.post<CreateWorkspaceRequestDto>('/workspaces', async ({ request }) => {
    const { name, slug, teamName: firstTeam } = await request.json();
    if (ofWorkspace(slug)) {
      return problem(409, `Sorry, the address ${slug} is taken.`);
    }

    return json(
      {
        id: `workspace_${slug}`,
        name,
        slug,
        teams: [{ id: `team_${slug}`, name: firstTeam }],
      },
      201,
    );
  }),

  api.get('/workspaces/:slug/github', ({ params }) =>
    ofWorkspace(params.slug)
      ? json({
          connected: settingsWorld().gitHubConnected,
          installUrl: INSTALL_URL,
        })
      : notFound(),
  ),

  api.get('/workspaces/:slug/github/installations', ({ params }) =>
    ofWorkspace(params.slug)
      ? json([
          {
            id: '58213907',
            account: params.slug,
            usedElsewhere: false,
            usedBy: null,
          },
        ])
      : notFound(),
  ),

  api.get('/me/github/star', () => json({ star: 'not-starred' })),

  api.put('/me/github/star', () =>
    json({ star: scenario().actions === 'succeed' ? 'starred' : 'unknown' }),
  ),

  api.post<ConnectGitHubRequestDto>(
    '/workspaces/:slug/github',
    async ({ params, request }) => {
      if (!ofWorkspace(params.slug)) {
        return notFound();
      }

      const { installationId } = await request.json();
      if (!installationId) {
        return problem(400, 'Sorry, that installation is missing its id.');
      }

      settingsWorld().gitHubConnected = true;
      return noContent();
    },
  ),

  api.get('/workspaces/:slug/harnesses', ({ params }) =>
    ofWorkspace(params.slug) ? json(HARNESSES) : notFound(),
  ),

  api.get('/workspaces/:slug/repositories', ({ params }) => {
    if (!ofWorkspace(params.slug)) {
      return notFound();
    }

    return json(
      settingsWorld().gitHubConnected
        ? REPOSITORIES.map((fullName) => ({ fullName }))
        : [],
    );
  }),

  api.get('/workspaces/:slug/runners', ({ params }) => {
    if (!ofWorkspace(params.slug)) {
      return notFound();
    }

    const { fleet, platformPoolOn } = settingsWorld();
    const { hosts, runners } = fleet;
    return json({
      hosts,
      runners,
      readyToRun:
        platformPoolOn ||
        hosts.some((host) => host.online) ||
        runners.length > 0,
      platformPoolOn,
    });
  }),

  api.delete('/workspaces/:slug/runners/hosts/:hostId', ({ params }) => {
    const { fleet } = settingsWorld();
    if (
      !ofWorkspace(params.slug) ||
      !fleet.hosts.some((each) => each.id === params.hostId)
    ) {
      return notFound();
    }

    fleet.hosts = fleet.hosts.filter((each) => each.id !== params.hostId);
    return noContent();
  }),

  api.get('/workspaces/:slug/runner-activity', ({ params }) =>
    ofWorkspace(params.slug)
      ? json(settingsWorld().fleet.activity)
      : notFound(),
  ),
];

export const settingsHandlers: RequestHandler[] = [
  ...resourceHandlers,
  ...teamHandlers,
  ...workspaceHandlers,
];
