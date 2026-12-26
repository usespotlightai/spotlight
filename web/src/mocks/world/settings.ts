import type {
  CustomSettingsPageDto,
  ConnectionToolRuleResponseDto,
  HarnessResponseDto,
  IntegrationViewResponseDto,
  MyConnectionResponseDto,
  OidcTrustSummaryResponseDto,
  WorkspaceSecretResponseDto,
  PersonConnectionResponseDto,
  RunnerPoolResourceResponseDto,
  TeamSkillResponseDto,
  WorkspaceTokenResourceResponseDto,
} from '@/lib/api';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import { GROWTH_ID, PLATFORM_ID, perWorld, WORKSPACE } from '@/mocks/world';
import { LOGOS } from '@/mocks/world/logos';
import { MAYA, PRIYA, SAM, TOM } from '@/mocks/world/people';
import {
  FLEET,
  type Fleet,
  NO_FLEET,
  RUNNER_POOLS,
} from '@/mocks/world/settings-runners';

export const WORKSPACE_ID = WORKSPACE.id;

export const SIGNED_IN = SAM;

export const INSTALL_URL =
  'https://github.com/apps/spotlight/installations/new';

const daysFromNow = (days: number) => daysAgo(-days);

export const HARNESSES: HarnessResponseDto[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    models: [
      { id: 'opus', name: 'Opus' },
      { id: 'sonnet', name: 'Sonnet' },
      { id: 'haiku', name: 'Haiku' },
    ],
    defaultModel: 'sonnet',
    efforts: ['low', 'medium', 'high'],
  },
  {
    id: 'codex',
    name: 'Codex',
    models: [{ id: 'gpt-5', name: 'GPT-5' }],
    defaultModel: 'gpt-5',
    efforts: ['low', 'medium', 'high'],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    models: [],
    defaultModel: '',
    efforts: [],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    models: [
      {
        id: 'anthropic/claude-sonnet-4-5',
        name: 'anthropic/claude-sonnet-4-5',
      },
      { id: 'opencode/big-pickle', name: 'opencode/big-pickle' },
    ],
    defaultModel: 'anthropic/claude-sonnet-4-5',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
];

export const REPOSITORIES = [
  'acme/api',
  'acme/worker',
  'acme/web',
  'acme/infra',
  'acme/docs',
  'acme/mobile',
];

const integration = (
  key: string,
  name: string,
  over: Partial<IntegrationViewResponseDto> = {},
): IntegrationViewResponseDto => ({
  integration: key,
  name,
  logo: null,
  path: `integrations/${key}`,
  connectionStatus: 'connected',
  connectionProblem: null,
  actsAs: 'team',
  linkedAccount: null,
  newHosts: [],
  spec: null,
  ...over,
});

const LINEAR = integration('linear', 'Linear', {
  logo: LOGOS.linear,
  actsAs: 'requester',
  linkedAccount: '@acme-bot',
});

const SENTRY = integration('sentry', 'Sentry', {
  logo: LOGOS.sentry,
  actsAs: 'requester',
  linkedAccount: 'acme',
});

const SLACK = integration('slack', 'Slack', {
  logo: LOGOS.slack,
  linkedAccount: 'Acme',
});

const INTEGRATIONS: Record<string, IntegrationViewResponseDto[]> = {
  [PLATFORM_ID]: [
    LINEAR,
    SENTRY,
    SLACK,
    integration('grafana', 'Grafana', {
      logo: LOGOS.grafana,
      linkedAccount: 'acme.grafana.net',
    }),
    integration('pagerduty', 'PagerDuty', {
      logo: LOGOS.pagerduty,
      connectionStatus: 'not-required',
    }),
    integration('payments-api', 'Payments API', {
      connectionStatus: 'not-required',
      spec: {
        kind: 'openapi',
        tools: 14,
        readAt: hoursAgo(3),
        problem: null,
      },
    }),
    integration('billing', 'Billing API', {
      spec: {
        kind: 'graphql',
        tools: 1,
        readAt: hoursAgo(0.2),
        problem: null,
      },
    }),
    integration('honeycomb', 'Honeycomb', {
      linkedAccount: 'acme-production',
      spec: {
        kind: 'mcp',
        tools: 24,
        readAt: hoursAgo(0.1),
        problem: null,
      },
    }),
    integration('statuspage', 'Statuspage', {
      connectionStatus: 'disconnected',
      spec: {
        kind: 'mcp',
        tools: 0,
        readAt: hoursAgo(0.1),
        problem: 'could not be read: status.acme.dev answered 401',
      },
    }),
  ],
  [GROWTH_ID]: [
    LINEAR,
    SLACK,
    integration('posthog', 'PostHog', { linkedAccount: 'acme-growth' }),
  ],
};

const TOOLS_OF: Record<string, string[]> = {
  linear: ['linear.issue', 'linear.comment', 'linear.issue-create'],
  sentry: ['sentry.issue', 'sentry.events'],
};

export const toolRules = (
  integration: string,
  rule: ConnectionToolRuleResponseDto['rule'] = 'allowed',
): ConnectionToolRuleResponseDto[] =>
  (TOOLS_OF[integration] ?? []).map((tool) => ({ tool, rule }));

export type TeamConnections = {
  mine: MyConnectionResponseDto[];
  people: PersonConnectionResponseDto[];
};

const person = (
  integration: string,
  who: typeof SAM,
  linkedAccount: string,
  connectedDaysAgo: number,
): PersonConnectionResponseDto => ({
  integration,
  personId: who.id,
  name: who.name,
  linkedAccount,
  connectedAt: daysAgo(connectedDaysAgo),
});

const CONNECTIONS: Record<string, TeamConnections> = {
  [PLATFORM_ID]: {
    mine: [
      {
        integration: 'linear',
        linkedAccount: '@sam',
        connectedAt: daysAgo(6),
        newHosts: [],
        tools: [
          { tool: 'linear.issue', rule: 'allowed' },
          { tool: 'linear.comment', rule: 'allowed' },
          { tool: 'linear.issue-create', rule: 'needs-approval' },
        ],
      },
    ],
    people: [
      person('linear', SAM, '@sam', 6),
      person('linear', MAYA, '@maya', 5),
      person('linear', TOM, '@tom', 2),
      person('sentry', MAYA, 'maya@acme.dev', 4),
    ],
  },
  [GROWTH_ID]: {
    mine: [
      {
        integration: 'linear',
        linkedAccount: '@sam',
        connectedAt: daysAgo(6),
        newHosts: [],
        tools: toolRules('linear'),
      },
    ],
    people: [
      person('linear', SAM, '@sam', 6),
      person('linear', PRIYA, '@priya', 9),
    ],
  },
};

const SKILLS: Record<string, TeamSkillResponseDto[]> = {
  [PLATFORM_ID]: [
    {
      key: 'grafana-dashboards',
      description: 'Reading this team’s dashboards before touching an alert.',
    },
    {
      key: 'our-migrations',
      description:
        'Generating database migrations, never writing them by hand.',
    },
    {
      key: 'release-notes',
      description: 'Writing release notes in the voice the team uses.',
    },
  ],
  [GROWTH_ID]: [
    {
      key: 'experiment-briefs',
      description: 'Writing an experiment brief with a metric and a stop rule.',
    },
  ],
};

export const workspaceToken = (
  name: string,
  over: Partial<WorkspaceTokenResourceResponseDto> = {},
): WorkspaceTokenResourceResponseDto => ({
  id: `token_${name.replace(/-/g, '_')}`,
  version: 1,
  address: name,
  warnings: [],
  workspaceId: WORKSPACE_ID,
  name,
  description: '',
  scopes: ['read'],
  issuedBy: SAM.id,
  issuedAt: daysAgo(0),
  expiresAt: daysFromNow(90),
  ...over,
});

const TOKENS: WorkspaceTokenResourceResponseDto[] = [
  workspaceToken('terraform', {
    description: 'Applies acme/infra from CI on every merge to main',
    scopes: ['configure', 'secrets', 'runners'],
    issuedAt: daysAgo(12),
    expiresAt: daysFromNow(78),
  }),
  workspaceToken('plans', {
    description: 'Plans acme/infra on every pull request',
    scopes: ['plan'],
    issuedAt: daysAgo(2),
    expiresAt: daysFromNow(28),
  }),
  workspaceToken('trust-setup', {
    scopes: ['configure', 'trusts'],
    issuedAt: daysAgo(40),
    expiresAt: null,
  }),
];

export const oidcTrust = (
  key: string,
  over: Partial<OidcTrustSummaryResponseDto> = {},
): OidcTrustSummaryResponseDto => ({
  id: `trust_${key.replace(/-/g, '_')}`,
  key,
  issuer: 'https://token.actions.githubusercontent.com',
  audience: 'https://api.usespotlight.ai',
  subject: 'repo:acme/infra:ref:refs/heads/main',
  claims: {},
  scopes: ['plan'],
  lifetimeMinutes: 60,
  description: '',
  createdBy: { id: SAM.id, name: SAM.name },
  createdAt: daysAgo(30),
  lastIssuedAt: null,
  ...over,
});

const OIDC_TRUSTS: OidcTrustSummaryResponseDto[] = [
  oidcTrust('buildkite-deploys', {
    issuer: 'https://agent.buildkite.com',
    audience: 'spotlight',
    subject: 'organization:acme:pipeline:deploys:ref:refs/heads/main:*',
    scopes: ['read'],
    lifetimeMinutes: 15,
    createdAt: daysAgo(60),
    lastIssuedAt: daysAgo(3),
  }),
  oidcTrust('infra-apply', {
    description:
      'Applies the Terraform configuration of the platform from the main branch after a reviewed change merges. Needs the configure, secrets and runners scopes, because the plan creates runner pools and rotates the secrets they use.',
    claims: { workflow: 'apply' },
    scopes: ['configure', 'secrets', 'runners'],
    createdAt: daysAgo(14),
    lastIssuedAt: hoursAgo(2),
  }),
  oidcTrust('infra-plan', {
    description: 'Plans every pull request in the infra repository',
    subject: 'repo:acme/infra:pull_request',
    lifetimeMinutes: 30,
    createdAt: daysAgo(5),
  }),
  oidcTrust('production-release', {
    subject: 'repo:acme/web:environment:production',
    scopes: ['configure'],
    createdBy: { id: 'user_9', name: null },
    createdAt: daysAgo(40),
    lastIssuedAt: daysAgo(9),
  }),
];

const SECRETS: WorkspaceSecretResponseDto[] = [
  {
    name: 'LINEAR_API_KEY',
    hosts: ['api.linear.app'],
    sandbox: 'stand-in',
    valueOrigin: 'terraform',
    valueSetAt: daysAgo(30),
    settable: false,
    reach: { usedByRuns: true, deliverable: true },
  },
  {
    name: 'STAGING_LOGIN_PASSWORD',
    hosts: ['staging.acme.dev'],
    sandbox: 'stand-in',
    valueOrigin: 'awaiting',
    valueSetAt: null,
    settable: true,
    reach: { usedByRuns: true, deliverable: true },
  },
  {
    name: 'STAGING_VIEWER_TOKEN',
    hosts: ['staging.acme.dev', 'api.staging.acme.dev'],
    sandbox: 'stand-in',
    valueOrigin: 'spotlight',
    valueSetAt: daysAgo(2),
    settable: true,
    reach: { usedByRuns: true, deliverable: true },
  },
  {
    name: 'DEV_GITHUB_APP_KEY',
    hosts: [],
    sandbox: 'env',
    valueOrigin: 'spotlight',
    valueSetAt: daysAgo(5),
    settable: true,
    reach: { usedByRuns: true, deliverable: true },
  },
];

export type SettingsWorld = {
  gitHubConnected: boolean;
  integrations: Partial<Record<string, IntegrationViewResponseDto[]>>;
  connections: Record<string, TeamConnections>;
  skills: Record<string, TeamSkillResponseDto[]>;
  tokens: WorkspaceTokenResourceResponseDto[];
  oidcTrusts: OidcTrustSummaryResponseDto[];
  secrets: WorkspaceSecretResponseDto[];
  pools: RunnerPoolResourceResponseDto[];
  fleet: Fleet;
  settingUp: string[];
  terraformApplied: boolean;
  // The pages that the deployment adds to the settings (SPOTLIGHT_CUSTOM_SETTINGS_PAGES). A story adds them.
  customPages: CustomSettingsPageDto[];
  platformPoolOn: boolean;
};

const NOBODY: TeamConnections = { mine: [], people: [] };

export const settingsWorld = perWorld((kind): SettingsWorld =>
  kind === 'empty'
    ? {
        gitHubConnected: false,
        integrations: { [PLATFORM_ID]: [], [GROWTH_ID]: [] },
        connections: {
          [PLATFORM_ID]: structuredClone(NOBODY),
          [GROWTH_ID]: structuredClone(NOBODY),
        },
        skills: { [PLATFORM_ID]: [], [GROWTH_ID]: [] },
        tokens: [],
        oidcTrusts: [],
        secrets: [],
        pools: [],
        fleet: structuredClone(NO_FLEET),
        settingUp: [],
        terraformApplied: false,
        customPages: [],
        platformPoolOn: false,
      }
    : {
        gitHubConnected: true,
        integrations: structuredClone(INTEGRATIONS),
        connections: structuredClone(CONNECTIONS),
        skills: structuredClone(SKILLS),
        tokens: structuredClone(TOKENS),
        oidcTrusts: structuredClone(OIDC_TRUSTS),
        secrets: structuredClone(SECRETS),
        pools: structuredClone(RUNNER_POOLS),
        fleet: structuredClone(FLEET),
        settingUp: [],
        terraformApplied: true,
        customPages: [],
        platformPoolOn: false,
      },
);

// The deployment has a settings page on which a workspace turns the platform pool on.
export const offerSandboxes = ({ on = false } = {}): void => {
  const settings = settingsWorld();
  settings.platformPoolOn = on;
  settings.customPages = [
    {
      id: 'sandboxes',
      label: 'Sandboxes',
      group: 'workspace',
      roles: ['owner', 'admin'],
      script: '/sandboxes/element.js',
      element: 'acme-sandboxes',
      platformPool: {
        name: 'Cloud sandboxes',
        description: 'No setup needed.',
      },
    },
  ];
};
