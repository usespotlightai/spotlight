// A workspace exported as Terraform, and applied again: is it the same configuration?
//
//   a team's own memories beside those of its line "team"   // → two resources, each with its files
//   a line that turned its canary off                       // → still off
//   a skill named by a line, but not exported               // → its key, and no reference
import type {
  ExportableConfigurationDto,
  ExportableResourceDto,
} from '@configuration/application/dto/exportable-configuration.dto';
import {
  resourceHcl,
  workspaceTerraform,
} from '@configuration/presentation/terraform/terraform-configuration';
import type {
  LineDefinition,
  LineDefinitionSearch,
  LineDefinitionStation,
  LineDefinitionStationSearch,
} from '@lines/application/contracts/line-definition.contract';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { blocksIn, readModule } from './terraform-modules';

type ResourceOf<K extends ExportableResourceDto['kind']> = Extract<
  ExportableResourceDto,
  { kind: K }
>;

const WORKSPACE = 'ws_1';

const team = (key: string): ResourceOf<'team'> => ({
  kind: 'team',
  ownedBy: 'workspace',
  id: `team_${key}`,
  address: key,
  key,
  name: key.toUpperCase(),
});

const STATION: LineDefinitionStation = {
  key: 'team',
  name: 'Work',
  kind: 'work',
  profile: 'careful',
  prompt: 'Do the task.\n',
  tools: ['linear.comment', 'github.comment'],
  skills: ['delivery', 'elsewhere'],
  alerts: [],
  passesTo: [],
  ends: true,
};

const line = (
  teamKey: string,
  key: string,
  more: Partial<LineDefinition> = {},
): ResourceOf<'line'> => ({
  kind: 'line',
  ownedBy: 'team',
  id: `line_${teamKey}_${key}`,
  address: `${teamKey}/${key}`,
  teamKey,
  key,
  definition: {
    key,
    name: 'A line',
    repositories: [{ name: 'acme/api' }],
    stations: [STATION],
    reactions: [],
    ...more,
  },
});

const memories = (
  teamKey: string,
  at: string | null = null,
  station: string | null = null,
): ResourceOf<'memory-set'> => {
  const address = [teamKey, at, station].filter((each) => each !== null);

  return {
    kind: 'memory-set',
    ownedBy: 'team',
    id: `memories_${address.join('_')}`,
    address: address.join('/'),
    teamKey,
    line: at,
    station,
    source: null,
    files: { queues: `Of ${address.join(', ')}.\n` },
  };
};

const pool = (key: string): ResourceOf<'runner-pool'> => ({
  kind: 'runner-pool',
  ownedBy: 'workspace',
  id: `pool_${key}`,
  address: key,
  key,
  labels: ['gpu'],
  maxRuns: null,
  tokenVersion: null,
  provision: null,
  workingCopies: null,
});

const PUSHED: ResourceOf<'runner-pool'> = {
  ...pool('jobs'),
  provision: {
    url: 'https://jobs.acme.dev',
    secretVersion: null,
    egress: 'egress_1',
    egressTraffic: 'all',
  },
};

const HOOK: ResourceOf<'hook'> = {
  kind: 'hook',
  ownedBy: 'team',
  id: 'hook_1',
  address: 'core/delivery',
  teamKey: 'core',
  key: 'delivery',
  on: 'tool.using',
  match: { tools: [], lines: [], stations: [], repositories: [], paths: [] },
  when: null,
  vars: {},
  steps: [{ name: 'tell', call: 'linear.comment', with: {} }],
  brief: null,
  signing: null,
  failure: null,
  timeoutSeconds: null,
};

const LINEAR: ResourceOf<'integration'> = {
  kind: 'integration',
  ownedBy: 'team',
  id: 'integration_1',
  address: 'core/linear',
  teamKey: 'core',
  integration: 'linear',
  definition: {
    integration: 'linear',
    actions: { comment: { auth: ['secret.TOKEN', 'secret.ELSEWHERE'] } },
    tools: { comment: { action: 'comment', retries: 2, asks: false } },
    nothing: null,
  },
  secretReferences: [
    { path: FieldPath.of(['actions', 'comment', 'auth', 0]), name: 'TOKEN' },
    {
      path: FieldPath.of(['actions', 'comment', 'auth', 1]),
      name: 'ELSEWHERE',
    },
  ],
};

const PROFILE: ResourceOf<'harness-profile'> = {
  kind: 'harness-profile',
  ownedBy: 'team',
  id: 'profile_1',
  address: 'core/careful',
  teamKey: 'core',
  key: 'careful',
  permissions: { allow: ['read'], ask: [], deny: ['read(.env)'] },
  mcpServers: [
    {
      name: 'linear',
      command: 'npx',
      args: ['-y', 'linear-mcp'],
      env: { KEY: 'secret.TOKEN', LEVEL: 'debug' },
    },
  ],
  native: { codex: { notify: false } },
  secrets: ['TOKEN', 'ELSEWHERE'],
  env: { API_KEY: 'TOKEN' },
  secretReferences: [
    { path: FieldPath.of(['mcpServers', 0, 'env', 'KEY']), name: 'TOKEN' },
    { path: FieldPath.of(['secrets', 0]), name: 'TOKEN' },
    { path: FieldPath.of(['secrets', 1]), name: 'ELSEWHERE' },
    { path: FieldPath.of(['env', 'API_KEY']), name: 'TOKEN' },
  ],
};

const SKILL: ResourceOf<'skill'> = {
  kind: 'skill',
  ownedBy: 'team',
  id: 'skill_1',
  address: 'core/delivery',
  teamKey: 'core',
  key: 'delivery',
  files: { 'SKILL.md': 'Ship.\n', 'team/delivery.md': 'How.' },
};

const secret = (name: string): ResourceOf<'secret'> => ({
  kind: 'secret',
  ownedBy: 'workspace',
  id: `secret_${name}`,
  address: name,
  name,
  bindings: [
    {
      host: 'api.linear.app',
      location: 'header',
      name: 'authorization',
      prefix: 'Bearer ',
    },
  ],
  sandbox: null,
  valueVersion: 1,
});

const judge = (teamKey: string): ResourceOf<'team-judge'> => ({
  kind: 'team-judge',
  ownedBy: 'team',
  id: `judge_${teamKey}`,
  address: teamKey,
  teamKey,
  harness: 'codex',
  profile: 'careful',
  model: 'gpt-5',
  effort: 'high',
});

const JUNO: ResourceOf<'agent'> = {
  kind: 'agent',
  ownedBy: 'team',
  id: 'agent_1',
  address: 'core/team',
  teamKey: 'core',
  agent: {
    id: 'agent_1',
    version: 1,
    teamId: 'team_core',
    key: 'team',
    name: 'Juno',
    role: '',
    avatar: { shape: 'clover', color: 'teal' },
    prompt: '',
    harness: null,
    model: null,
    effort: null,
    repositories: null,
    tools: [],
    tasks: { lines: [], file: 'automatic', maxOpen: 2 },
    monthlyCeiling: 50,
    routines: [],
    managedBy: 'app',
  },
};

const HOME: ResourceOf<'workspace'> = {
  kind: 'workspace',
  id: WORKSPACE,
  address: 'acme',
  slug: 'acme',
  name: 'Acme',
  outboundHosts: [],
};

const TEAMS = [team('core'), team('3d'), team('core-delivery')];

// Keys that meet: a line, a station and a skill named "team" or "delivery", and teams whose keys begin alike.
const REST: readonly ExportableResourceDto[] = [
  secret('TOKEN'),
  secret('TEAM_TOKEN'),
  {
    kind: 'oidc-trust',
    ownedBy: 'workspace',
    id: 'oidc_1',
    address: 'team',
    key: 'team',
    issuer: 'https://token.actions.githubusercontent.com',
    audience: 'spotlight',
    subject: 'repo:acme/platform',
    claims: {},
    scopes: ['plan'],
    lifetimeMinutes: 10,
    description: '',
  },
  {
    kind: 'runner-trust',
    ownedBy: 'workspace',
    id: 'trust_1',
    address: 'team',
    key: 'team',
    issuer: 'https://oidc.acme.dev',
    subject: 'system:runner',
    audience: 'spotlight',
    labels: [],
    workingCopies: null,
  },
  {
    kind: 'egress',
    ownedBy: 'workspace',
    id: 'egress_1',
    address: 'team',
    key: 'team',
    url: 'https://egress.acme.dev',
    tokenVersion: null,
  },
  pool('team'),
  PUSHED,
  {
    kind: 'workspace-runners',
    ownedBy: 'workspace',
    id: 'runners_1',
    address: 'acme',
    trusts: ['team', 'elsewhere'],
    pools: ['jobs', 'elsewhere'],
    workingCopies: null,
  },
  line('core', 'team'),
  line('core', 'delivery'),
  line('3d', 'team'),
  line('core-delivery', 'team'),
  SKILL,
  memories('core'),
  memories('core', 'team'),
  memories('core', 'team', 'team'),
  memories('core', 'delivery', 'team'),
  memories('core', 'line'),
  memories('3d'),
  memories('core-delivery'),
  LINEAR,
  HOOK,
  PROFILE,
  judge('core'),
  judge('3d'),
  JUNO,
];

const nameOf = (resource: ExportableResourceDto): string =>
  `${resource.kind} ${resource.address}`;

// Each setting that a person may leave out, by the resource that has it.
const onLine =
  (more: Partial<LineDefinition>) =>
  (resource: ExportableResourceDto): ExportableResourceDto =>
    resource.kind === 'line'
      ? { ...resource, definition: { ...resource.definition, ...more } }
      : resource;

const onStation =
  (more: Partial<LineDefinitionStation>) =>
  (resource: ExportableResourceDto): ExportableResourceDto =>
    resource.kind === 'line'
      ? {
          ...resource,
          definition: {
            ...resource.definition,
            stations: resource.definition.stations.map((each) => ({
              ...each,
              ...more,
            })),
          },
        }
      : resource;

const onSearch =
  (more: LineDefinitionSearch) =>
  (resource: ExportableResourceDto): ExportableResourceDto =>
    resource.kind === 'line'
      ? onLine({ search: { ...resource.definition.search, ...more } })(resource)
      : resource;

const onStationSearch =
  (more: LineDefinitionStationSearch) =>
  (resource: ExportableResourceDto): ExportableResourceDto =>
    resource.kind === 'line'
      ? onStation({
          search: { ...resource.definition.stations[0].search, ...more },
        })(resource)
      : resource;

const on =
  <K extends ExportableResourceDto['kind']>(
    kind: K,
    change: (resource: ResourceOf<K>) => ExportableResourceDto,
  ) =>
  (resource: ExportableResourceDto): ExportableResourceDto =>
    ofKind(resource, kind) ? change(resource) : resource;

function ofKind<K extends ExportableResourceDto['kind']>(
  resource: ExportableResourceDto,
  kind: K,
): resource is ResourceOf<K> {
  return resource.kind === kind;
}

const KEEPING = {
  enabled: true,
  maxOpen: 3,
  searchMaxOpen: 1,
  file: 'suggest',
  search: 'off',
};
const CANARY = {
  enabled: true,
  share: 0.3,
  window: '14d',
  margin: 0.05,
  harmMargin: 0.1,
  onPass: 'suggest',
};

const LINE_SETTINGS = {
  role: onLine({ role: 'delivery' }),
  'runners of a line': onLine({ runners: ['build-1'] }),
  'its working copies': onLine({ workingCopies: { store: 'pando-eu' } }),
  'no warm sandboxes': onLine({ warmSandboxes: 0 }),
  'warm sandboxes': onLine({ warmSandboxes: 2 }),
  assignee: onLine({ defaultAssignee: 'ada@example.com' }),
  'a default agent': onLine({ defaultAgent: 'juno' }),
  'an image': onLine({
    repositories: [{ name: 'acme/api', image: 'x:1', setup: 'npm ci' }],
  }),
  reactions: onLine({
    reactions: [
      { happening: 'github.checks.failed', from: 'team', to: 'team' },
      { happening: 'github.closed', to: 'team' },
    ],
  }),
  'plain reviews': onLine({ reviews: { skip: {} } }),
  reviews: onLine({
    reviews: {
      start: 'mentioned',
      mention: '@spotlight',
      label: 'spotlight',
      skip: { spotlight: false, drafts: true, authors: [] },
    },
  }),
  'a replay check': onLine({ replayCheck: { currency: 'USD', minGain: 0.05 } }),
  'a full replay check': onLine({
    replayCheck: {
      currency: 'EUR',
      minGain: 0.1,
      maxRegressions: 0,
      ceiling: 9,
    },
  }),
  source: onLine({ source: { repository: 'acme/infra', path: 'line.tf' } }),
  maintenance: onLine({ maintenance: { ...KEEPING, station: 'team' } }),
  'its canary off': onLine({
    maintenance: { ...KEEPING, canary: { ...CANARY, enabled: false } },
  }),
  'a canary window in hours': onLine({
    maintenance: { ...KEEPING, canary: { ...CANARY, window: '336h' } },
  }),
  'another canary': onLine({
    maintenance: {
      ...KEEPING,
      canary: { ...CANARY, share: 0.1, window: '7d', onPass: 'merge' },
    },
  }),
  'a line that searches': onSearch({
    enabled: true,
    currency: 'USD',
    period: '7d',
    onAlert: false,
    cooldown: '3d',
  }),
  'its ceilings': onSearch({ monthlyCeiling: 100, ceiling: 10 }),
  'its canary month': onSearch({ canaryMonthlyCeiling: 40 }),
  'line requests 3': onSearch({ requestsPerDay: 3 }),
  'line requests 4': onSearch({ requestsPerDay: 4 }),
  'line gates as they are': onSearch({
    catastropheMargin: 0.25,
    gateTasks: 6,
    gateWaitDays: 21,
  }),
  'line gates': onSearch({
    catastropheMargin: 0.2,
    gateTasks: 8,
    gateWaitDays: 28,
  }),
  'station requests 3': onStationSearch({ requestsPerDay: 3 }),
  'station requests 5': onStationSearch({ requestsPerDay: 5 }),
  'a station that searches': onStationSearch({
    enabled: false,
    ceiling: 20,
    period: '1d',
    onAlert: true,
    cooldown: '12h',
    iterations: 4,
    repeats: 2,
    objective: 'cost',
    agent: { harness: 'codex', model: 'gpt-5', effort: 'high' },
  }),
  'a plain agent': onStationSearch({ agent: { harness: 'codex' } }),
  'a judge': onStation({ judge: { claims: ['It adds a test.', 'Two.'] } }),
  'a judge of all': onStation({
    judge: { claims: ['It adds a test.'], passThreshold: 1, mustHold: [] },
  }),
  'a strict judge': onStation({
    judge: {
      claims: ['It adds a test.', 'Two.'],
      passThreshold: 0.5,
      mustHold: ['Two.'],
    },
  }),
  alerts: onStation({
    alerts: [
      { measure: 'cost_per_run', above: 5, over: 10 },
      { measure: 'merged_rate', below: 0, over: 20 },
      { measure: 'sent_back_rate', risesBy: 0.2, over: 20 },
      { measure: 'accepted_rate', fallsBy: 0.1, over: 20 },
    ],
  }),
  'its harness': onStation({
    harness: 'codex',
    model: 'gpt-5',
    effort: 'high',
    color: '#6d78d5',
    description: 'Works.',
    check: 'npm test',
    runners: [],
  }),
  switches: onStation({ diffs: false, decisions: true, memories: false }),
  'no prompt': onStation({ prompt: undefined, profile: undefined }),
} as const;

const SENDING: ResourceOf<'hook'>['steps'] = [
  { name: 'call', call: 'github.comment', with: { body: 'x', count: 0 } },
  {
    name: 'send',
    request: {
      url: 'https://acme.dev',
      headers: { 'x-team': 'core' },
      body: null,
      from: 'network',
      runners: ['vpc'],
    },
  },
  {
    name: 'ping',
    request: {
      url: 'https://acme.dev',
      headers: {},
      body: undefined,
      from: null,
      runners: [],
    },
  },
];

const ROUTINES: ResourceOf<'agent'>['agent']['routines'] = [
  {
    key: 'morning',
    cron: '0 9 * * 1-5',
    timezone: 'Europe/Luxembourg',
    on: null,
    match: {},
    instruction: 'Look.',
  },
  {
    key: 'red-main',
    cron: null,
    timezone: null,
    on: 'github.checks.failed',
    match: { branch: 'main' },
    instruction: 'Look.',
  },
];

const OTHER_SETTINGS = {
  hosts: on('workspace', (each) => ({
    ...each,
    outboundHosts: ['*.acme.io', 'example.com'],
  })),
  'a secret of its own': on('secret', (each) => ({
    ...each,
    bindings: [],
    sandbox: 'env',
    valueVersion: null,
  })),
  claims: on('oidc-trust', (each) => ({
    ...each,
    claims: { 'repository.id': '1', ref: 'main' },
    description: 'Deploys',
  })),
  'copies of a trust': on('runner-trust', (each) => ({
    ...each,
    workingCopies: { store: 's3://acme', base: null },
  })),
  'copies of a pool': on('runner-pool', (each) => ({
    ...each,
    workingCopies: { store: 's3://acme', base: 'v1' },
  })),
  'limits of a pool': on('runner-pool', (each) => ({
    ...each,
    maxRuns: 4,
    tokenVersion: 2,
    provision: each.provision && {
      ...each.provision,
      secretVersion: 3,
      egressTraffic: 'bound',
    },
  })),
  'the egress of Spotlight': on('runner-pool', (each) => ({
    ...each,
    provision: each.provision && { ...each.provision, egress: 'platform' },
  })),
  'no egress': on('runner-pool', (each) => ({
    ...each,
    provision: each.provision && { ...each.provision, egress: null },
  })),
  'an egress token': on('egress', (each) => ({ ...each, tokenVersion: 2 })),
  'copies of no line': on('workspace-runners', (each) => ({
    ...each,
    workingCopies: { store: 'pando-eu' },
  })),
  'a folder of memories': on('memory-set', (each) => ({
    ...each,
    source: { repository: 'acme/infra', path: 'memory' },
  })),
  'no memories': on('memory-set', (each) => ({ ...each, files: {} })),
  'a hook that matches': on('hook', (each) => ({
    ...each,
    match: {
      tools: ['linear.comment', 'github.comment'],
      lines: ['delivery'],
      stations: ['team'],
      repositories: ['acme/api'],
      paths: ['src/**'],
    },
    when: "event.inputs.body != ''",
    vars: { channel: 'C1' },
  })),
  'a hook that signs': on('hook', (each) => ({
    ...each,
    signing: { secretVersion: 2 },
    failure: 'block',
    timeoutSeconds: 20,
    brief: 'Say what broke.',
  })),
  'a hook with a token': on('hook', (each) => ({
    ...each,
    signing: { oidc: { audience: 'acme' } },
  })),
  'a hook that sends': on('hook', (each) => ({
    ...each,
    steps: SENDING,
  })),
  'an agent with rights': on('agent', (each) => ({
    ...each,
    agent: {
      ...each.agent,
      harness: 'codex',
      model: 'gpt-5',
      effort: 'high',
      repositories: ['acme/api'],
      tools: ['linear', 'linear.comment', 'sentry'],
      tasks: { lines: ['delivery', 'gone'], file: 'propose', maxOpen: 3 },
    },
  })),
  'an agent of no repository': on('agent', (each) => ({
    ...each,
    agent: { ...each.agent, repositories: [] },
  })),
  'an agent with routines': on('agent', (each) => ({
    ...each,
    agent: { ...each.agent, routines: ROUTINES },
  })),
  'an empty profile': on('harness-profile', (each) => ({
    ...each,
    permissions: { allow: [], ask: [], deny: [] },
    mcpServers: [],
    native: {},
    secrets: [],
    env: {},
    secretReferences: [],
  })),
} as const;

const SETTINGS: Readonly<
  Record<string, (resource: ExportableResourceDto) => ExportableResourceDto>
> = { ...LINE_SETTINGS, ...OTHER_SETTINGS };

const TEXTS = [
  '',
  ' ',
  ' around ',
  'one line\n',
  'two\nlines',
  'two\nlines\n',
  '\n\n',
  'a\r\nb\r\n',
  'EOT\nEOT1\n',
  '  EOT\nx\n',
  // oxlint-disable-next-line no-template-curly-in-string -- what Terraform would read as its own
  '${{ inputs.body }}',
  // oxlint-disable-next-line no-template-curly-in-string -- the same, in a heredoc
  '%{ if x }\n$${y}\n',
  '"quoted" \\ and \\n',
  '\u0000\u0001\u007f\t',
  '# no comment // here /* or here */',
  'é 😀 \u2028',
  '__proto__',
  'null',
] as const;

// Where a person writes a text of their own.
const PLACES: Readonly<
  Record<
    string,
    (text: string) => (resource: ExportableResourceDto) => ExportableResourceDto
  >
> = {
  'the name of the workspace': (name) =>
    on('workspace', (each) => ({ ...each, name })),
  'the name of a team': (name) => on('team', (each) => ({ ...each, name })),
  'the prefix of a secret': (prefix) =>
    on('secret', (each) => ({
      ...each,
      bindings: each.bindings.map((bound) => ({ ...bound, prefix })),
    })),
  'a trust': (text) =>
    on('oidc-trust', (each) => ({
      ...each,
      subject: text,
      description: text,
      claims: { [text]: text },
    })),
  'the name of a line': (name) => onLine({ name }),
  'a prompt': (prompt) => onStation({ prompt }),
  'a check': (check) => onStation({ check, description: check }),
  'a setup': (setup) => onLine({ repositories: [{ name: 'acme/api', setup }] }),
  'the claims of a judge': (claim) =>
    onStation({ judge: { claims: [claim, 'Two.'], mustHold: [claim] } }),
  'the file of a skill': (text) =>
    on('skill', (each) => ({ ...each, files: { 'SKILL.md': text } })),
  'a memory': (text) =>
    on('memory-set', (each) => ({ ...each, files: { queues: text } })),
  'an integration': (text) =>
    on('integration', (each) => ({
      ...each,
      definition: {
        ...each.definition,
        [text || 'empty']: [text, { deep: text, [text]: [[text]] }],
        described: text,
      },
    })),
  'a hook': (text) =>
    on('hook', (each) => ({
      ...each,
      when: text,
      brief: text,
      vars: { [text]: text },
      steps: [
        { name: 'tell', call: 'linear.comment', with: { [text]: text } },
        {
          name: 'send',
          request: {
            url: 'https://acme.dev',
            headers: { 'x-text': text },
            body: { text, all: [text] },
            from: null,
            runners: [],
          },
        },
      ],
    })),
  'a profile': (text) =>
    on('harness-profile', (each) => ({
      ...each,
      permissions: { allow: [], ask: [`execute(${text})`], deny: [] },
      mcpServers: each.mcpServers.map((server) => ({
        ...server,
        command: text,
        args: [text, text],
        env: { ...server.env, LEVEL: text },
      })),
      native: { codex: { [text]: text } },
    })),
  'an agent': (text) =>
    on('agent', (each) => ({
      ...each,
      agent: {
        ...each.agent,
        role: text,
        prompt: text,
        routines: ROUTINES.map((routine) => ({
          ...routine,
          match: { [text]: text },
          instruction: text,
        })),
      },
    })),
  'the model of a judge': (model) =>
    on('team-judge', (each) => ({ ...each, model })),
};

interface History {
  // Beside the workspace and the teams that own them: these, or all but these.
  readonly only?: readonly string[];
  readonly without?: string;
  readonly settings?: readonly string[];
  readonly text?: { readonly of: string; readonly says: string };
}

const pairsOf = <T,>(all: readonly T[]): (readonly T[])[] =>
  all.flatMap((one, at) => [
    [one],
    ...all.slice(at + 1).map((other) => [one, other]),
  ]);

const HISTORIES: readonly History[] = [
  {},
  { only: [] },
  ...REST.map((each) => ({ without: nameOf(each) })),
  ...pairsOf(REST.map(nameOf)).map((only) => ({ only })),
  ...pairsOf(Object.keys(LINE_SETTINGS)).map((settings) => ({ settings })),
  ...pairsOf(Object.keys(OTHER_SETTINGS)).map((settings) => ({ settings })),
  ...Object.keys(PLACES).flatMap((of) =>
    TEXTS.map((says) => ({ text: { of, says } })),
  ),
];

const resourcesOf = ({
  only,
  without,
  settings = [],
  text,
}: History): readonly ExportableResourceDto[] => {
  const chosen = REST.filter(
    (each) =>
      nameOf(each) !== without && (!only || only.includes(nameOf(each))),
  );
  const teams = TEAMS.filter(
    ({ key }) =>
      !only ||
      chosen.some(
        (each) =>
          each.kind !== 'workspace' &&
          each.ownedBy === 'team' &&
          each.teamKey === key,
      ),
  );
  const changes = [
    ...settings.map((each) => SETTINGS[each]),
    ...(text ? [PLACES[text.of](text.says)] : []),
  ];

  return [HOME, ...teams, ...chosen].map((each) =>
    changes.reduce((changed, change) => change(changed), each),
  );
};

const configurationOf = (history: History): ExportableConfigurationDto => ({
  workspaceId: WORKSPACE,
  workspaceSlug: 'acme',
  provider: {
    source: 'usespotlightai/spotlight',
    version: '0.1.0',
    url: 'https://spotlight.acme.dev',
  },
  resources: resourcesOf(history),
});

type Settings = Readonly<Record<string, unknown>>;

interface Applied {
  readonly type: string;
  readonly adopts: string;
  readonly settings: Settings;
  readonly refersTo: readonly string[];
}

const TYPES: Readonly<Partial<Record<ExportableResourceDto['kind'], string>>> =
  {
    'memory-set': 'spotlight_memories',
  };

const typeOf = (kind: ExportableResourceDto['kind']): string =>
  TYPES[kind] ?? `spotlight_${kind.replaceAll('-', '_')}`;

const adoptedBy = (resource: ExportableResourceDto): string =>
  resource.kind === 'workspace'
    ? resource.address
    : `${WORKSPACE}/${resource.address}`;

const idOf = (resource: ExportableResourceDto): string =>
  `${typeOf(resource.kind)} ${adoptedBy(resource)}`;

const isRecord = (value: unknown): value is Settings =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const snake = (name: string): string =>
  name.replace(/[A-Z]/g, (each) => `_${each.toLowerCase()}`);

// The fields of a line that Terraform writes as blocks, by the name of the block.
const BLOCKS: Readonly<Partial<Record<string, string>>> = {
  repositories: 'repository',
  stations: 'station',
  reactions: 'reaction',
  alerts: 'alert',
  judge: 'judge',
  reviews: 'reviews',
  skip: 'skip',
  replayCheck: 'replay_check',
  maintenance: 'maintenance',
  canary: 'canary',
  source: 'source',
  agent: 'agent',
};

// Each field of a line's definition is an attribute or a block of its name.
const written = (fields: object): Settings =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([field, value]): [string, unknown][] => {
      const type =
        BLOCKS[field] ??
        (field === 'search' && isRecord(value) ? field : undefined);

      if (value === undefined) {
        return [];
      }
      if (type === undefined) {
        return [[snake(field), value]];
      }

      const each: readonly unknown[] = Array.isArray(value) ? value : [value];

      return each.length === 0
        ? []
        : [[type, each.map((one) => (isRecord(one) ? written(one) : one))]];
    }),
  );

const inBlocks = (
  settings: Settings,
  type: string,
  change: (block: Settings) => Settings,
): Settings => {
  const blocks = settings[type];

  return Array.isArray(blocks)
    ? {
        ...settings,
        [type]: blocks.map((each: unknown) =>
          isRecord(each) ? change(each) : each,
        ),
      }
    : settings;
};

const LINE_SEARCH = {
  requests_per_day: 3,
  catastrophe_margin: 0.25,
  gate_tasks: 6,
  gate_wait_days: 21,
};

// What each kind has when a person leaves it out.
const LEFT_OUT: Readonly<Partial<Record<string, Settings>>> = {
  spotlight_workspace: { outbound_hosts: [] },
  spotlight_secret: { sandbox: null, value_wo: null, value_wo_version: null },
  spotlight_oidc_trust: { claims: {}, description: '' },
  spotlight_runner_trust: { working_copies: null },
  spotlight_runner_pool: {
    max_runs: null,
    provision: null,
    token: null,
    token_version: null,
    working_copies: null,
  },
  spotlight_egress: { token_version: null },
  spotlight_workspace_runners: { working_copies: null },
  spotlight_line: { warm_sandboxes: 0 },
  spotlight_memories: { line: null, station: null, source: null },
  spotlight_harness_profile: { secrets: [], env: {} },
  spotlight_agent: {
    role: '',
    prompt: '',
    harness: null,
    model: null,
    effort: null,
    repositories: null,
    tools: [],
  },
  spotlight_hook: {
    match: {},
    when: null,
    vars: {},
    signing: null,
    failure: null,
    timeout_seconds: null,
    brief: null,
  },
};

const NO_MATCH = {
  tools: [],
  lines: [],
  stations: [],
  repositories: [],
  paths: [],
};

const within = (value: unknown, leftOut: Settings): unknown =>
  isRecord(value)
    ? {
        ...leftOut,
        ...Object.fromEntries(
          Object.entries(value).filter(([, each]) => each !== undefined),
        ),
      }
    : value;

// The settings as they apply, whether a person wrote them out or left them out.
const filled = (type: string, settings: Settings): Settings => {
  const all = { ...LEFT_OUT[type], ...settings };

  if (type === 'spotlight_line') {
    const search: unknown = Array.isArray(all.search) ? all.search[0] : null;
    const line = { ...LINE_SEARCH, ...(isRecord(search) ? search : {}) };

    return inBlocks(
      inBlocks(all, 'search', (each) => ({ ...LINE_SEARCH, ...each })),
      'station',
      (station) =>
        inBlocks(
          inBlocks(station, 'judge', (each) => ({
            pass_threshold: 1,
            must_hold: [],
            ...each,
          })),
          'search',
          (each) => ({ requests_per_day: line.requests_per_day, ...each }),
        ),
    );
  }
  if (type === 'spotlight_hook') {
    return {
      ...all,
      match: within(all.match, NO_MATCH),
      steps: Array.isArray(all.steps)
        ? all.steps.map((step: unknown) =>
            isRecord(step) && 'request' in step
              ? {
                  ...step,
                  request: within(step.request, {
                    headers: {},
                    body: 'no body',
                    from: null,
                    runners: [],
                  }),
                }
              : within(step, { with: {} }),
          )
        : all.steps,
    };
  }

  return {
    ...all,
    ...('working_copies' in all
      ? { working_copies: within(all.working_copies, { base: null }) }
      : {}),
    ...('provision' in all
      ? {
          provision: within(all.provision, {
            secret_version: null,
            egress: null,
            egress_traffic: 'all',
          }),
        }
      : {}),
  };
};

const ASKED = 'asked for in secret';

const settingsOf = (
  resource: ExportableResourceDto,
  egressOf: (id: string) => string,
): Settings => {
  switch (resource.kind) {
    case 'workspace':
      return {
        name: resource.name,
        slug: resource.slug,
        outbound_hosts: resource.outboundHosts,
      };
    case 'team':
      return { key: resource.key, name: resource.name };
    case 'secret':
      return {
        name: resource.name,
        bindings: resource.bindings,
        sandbox: resource.sandbox,
        value_wo: resource.valueVersion === null ? null : ASKED,
        value_wo_version: resource.valueVersion,
      };
    case 'oidc-trust':
      return {
        key: resource.key,
        issuer: resource.issuer,
        audience: resource.audience,
        subject: resource.subject,
        claims: resource.claims,
        scopes: resource.scopes,
        lifetime_minutes: resource.lifetimeMinutes,
        description: resource.description,
      };
    case 'runner-trust':
      return {
        key: resource.key,
        issuer: resource.issuer,
        subject: resource.subject,
        audience: resource.audience,
        labels: resource.labels,
        working_copies: resource.workingCopies,
      };
    case 'egress':
      return {
        key: resource.key,
        url: resource.url,
        token: `${ASKED}, or none`,
        token_version: resource.tokenVersion,
      };
    case 'runner-pool': {
      const { provision } = resource;

      return {
        key: resource.key,
        labels: resource.labels,
        max_runs: resource.maxRuns,
        working_copies: resource.workingCopies,
        ...(provision
          ? {
              provision: {
                url: provision.url,
                secret: ASKED,
                secret_version: provision.secretVersion,
                egress:
                  provision.egress === null ? null : egressOf(provision.egress),
                egress_traffic: provision.egressTraffic,
              },
            }
          : {
              token: `${ASKED}, or none`,
              token_version: resource.tokenVersion,
            }),
      };
    }
    case 'workspace-runners':
      return {
        trusts: resource.trusts,
        pools: resource.pools,
        working_copies: resource.workingCopies,
      };
    case 'line':
      return written(resource.definition);
    case 'skill':
      return { key: resource.key, files: resource.files };
    case 'memory-set':
      return {
        line: resource.line,
        station: resource.station,
        source: resource.source,
        files: resource.files,
      };
    case 'integration':
      return { definition: resource.definition };
    case 'hook': {
      const { signing } = resource;

      return {
        key: resource.key,
        on: resource.on,
        match: resource.match,
        when: resource.when,
        vars: resource.vars,
        steps: resource.steps,
        signing:
          signing && 'secretVersion' in signing
            ? { secret_wo: ASKED, secret_wo_version: signing.secretVersion }
            : signing,
        failure: resource.failure,
        timeout_seconds: resource.timeoutSeconds,
        brief: resource.brief,
      };
    }
    case 'harness-profile':
      return {
        key: resource.key,
        permissions: resource.permissions,
        mcp_servers: resource.mcpServers,
        native: resource.native,
        secrets: resource.secrets,
        env: resource.env,
      };
    case 'agent': {
      const { agent } = resource;

      return {
        key: agent.key,
        name: agent.name,
        role: agent.role,
        prompt: agent.prompt,
        harness: agent.harness,
        model: agent.model,
        effort: agent.effort,
        repositories: agent.repositories,
        tools: agent.tools,
        monthly_ceiling: agent.monthlyCeiling,
        avatar: [agent.avatar],
        tasks: [
          {
            lines: agent.tasks.lines,
            file: agent.tasks.file,
            max_open: agent.tasks.maxOpen,
          },
        ],
        ...(agent.routines.length === 0
          ? {}
          : {
              routine: agent.routines.map((each) => ({
                key: each.key,
                instruction: each.instruction,
                ...(each.cron === null
                  ? {}
                  : { cron: each.cron, timezone: each.timezone }),
                ...(each.on === null ? {} : { on: each.on }),
                ...(Object.keys(each.match).length === 0
                  ? {}
                  : { match: each.match }),
              })),
            }),
      };
    }
    case 'team-judge':
      return {
        harness: resource.harness,
        profile: resource.profile,
        model: resource.model,
        effort: resource.effort,
      };
  }
};

// The resources that this one names, by kind and address, whether they are exported or not.
const namedBy = (resource: ExportableResourceDto): readonly string[] => {
  if (resource.kind === 'workspace') {
    return [];
  }

  const own = (kind: string, key: string): string =>
    resource.ownedBy === 'team'
      ? `${kind} ${resource.teamKey}/${key}`
      : `${kind} ${key}`;
  const tools = (all: readonly string[]): readonly string[] =>
    all.map((each) => own('integration', each.split('.')[0]));
  const named = ((): readonly string[] => {
    switch (resource.kind) {
      case 'line':
        return resource.definition.stations.flatMap((each) => [
          ...(each.profile === undefined
            ? []
            : [own('harness-profile', each.profile)]),
          ...each.skills.map((key) => own('skill', key)),
          ...tools(each.tools),
        ]);
      case 'memory-set':
        return resource.line === null ? [] : [own('line', resource.line)];
      case 'hook':
        return tools([
          ...resource.match.tools,
          ...resource.steps.flatMap((each) =>
            'call' in each ? [each.call] : [],
          ),
        ]);
      case 'agent':
        return [
          ...tools(resource.agent.tools),
          ...resource.agent.tasks.lines.map((key) => own('line', key)),
        ];
      case 'team-judge':
        return [own('harness-profile', resource.profile)];
      case 'integration':
      case 'harness-profile':
        return resource.secretReferences.map(({ name }) => `secret ${name}`);
      case 'workspace-runners':
        return [
          ...resource.trusts.map((key) => `runner-trust ${key}`),
          ...resource.pools.map((key) => `runner-pool ${key}`),
        ];
      case 'runner-pool':
        return resource.provision?.egress === 'egress_1' ? ['egress team'] : [];
      case 'team':
      case 'secret':
      case 'oidc-trust':
      case 'runner-trust':
      case 'egress':
      case 'skill':
        return [];
    }
  })();

  return [
    resource.ownedBy === 'team' ? `team ${resource.teamKey}` : 'workspace acme',
    ...named,
  ];
};

const byId = (one: Applied, other: Applied): number =>
  `${one.type} ${one.adopts}` < `${other.type} ${other.adopts}` ? -1 : 1;

oracleProperty({
  id: 'terraform-exports',
  law: {
    statement:
      'Terraform reads the export of a workspace, and each of its resources is there once, imported at its address. Applied again, each has the settings that it has now: every text as it is written, every file byte for byte, and what the export leaves out is what that setting is when it is left out. A resource refers to its owner and to each resource of the export that it names, so that a first apply creates them in order, and names any other as it is. The values that Spotlight never returns are asked for, each in a sensitive variable of its own. Each file beside the module is read by one resource. A resource shown on its own is written as it is in the export of its workspace.',
    authority:
      "The titles of terraform-configuration.spec.ts: 'imports every other resource by its workspace id and address', 'keeps each prompt in its own file byte for byte, read with file()', 'writes requests_per_day only where it is not the default 3, and a station’s 3 under a line that takes more', 'writes a secret without its value, reading it from a sensitive variable', and 'writes the default assignee of a line only when it names one'. terraform-export.e2e-spec.ts: 'refers to what each resource names, so a first apply creates them in order', and 'exports the same files again, even after each resource is written back as it reads'. terraform-configuration.ts: 'the export writes it only where leaving it out would give the station another value'. station-change-refusals.ts names canary_monthly_ceiling, and config-pull-request-body.ts on_pass, as settings of a line in Terraform.",
    limits:
      'The module is read by a small reader of this oracle, not by Terraform, and what a setting is when it is left out is written down here. Whether the pinned provider knows each setting is not covered. A line has one station. A resource is shown on its own only with the settings and texts it starts with. The texts are tried at the places where a person writes one of their own, also where Spotlight would refuse some of them. How the files are named and laid out, and the provider block, are in plain tests.',
  },
  owns: [
    'src/contexts/configuration/presentation/terraform/terraform-configuration.ts#workspaceTerraform',
    'src/contexts/configuration/presentation/terraform/terraform-configuration.ts#resourceHcl',
    'src/contexts/configuration/application/contracts/terraform-names.contract.ts#terraformNameOf',
    'src/contexts/configuration/application/contracts/terraform-names.contract.ts#terraformMemoriesNameOf',
    'src/contexts/configuration/application/rendering/terraform-layout.ts#terraformFileOf',
  ],
  histories: HISTORIES,
  label: ({ only, without, settings, text }) =>
    [
      only
        ? only.length === 0
          ? 'a workspace with nothing'
          : `only ${only.join(' and ')}`
        : 'everything',
      ...(without === undefined ? [] : [`but ${without}`]),
      ...(settings ? [`with ${settings.join(' and ')}`] : []),
      ...(text ? [`with ${JSON.stringify(text.says)} as ${text.of}`] : []),
    ].join(' '),
  resolve: (history: History) => history,
  model: (history): readonly Applied[] => {
    const resources = resourcesOf(history);
    const exported = new Map(
      resources.map((each) => [nameOf(each), idOf(each)]),
    );
    const egressOf = (id: string): string =>
      (id === 'egress_1' ? exported.get('egress team') : undefined) ?? id;

    return resources
      .map((resource): Applied => {
        const owner =
          resource.kind === 'workspace'
            ? {}
            : resource.ownedBy === 'team'
              ? { team_id: exported.get(`team ${resource.teamKey}`) }
              : { workspace_id: exported.get('workspace acme') };
        const type = typeOf(resource.kind);

        return {
          type,
          adopts: adoptedBy(resource),
          settings: filled(type, {
            ...owner,
            ...settingsOf(resource, egressOf),
          }),
          refersTo: [
            ...new Set(
              namedBy(resource).flatMap((each) => exported.get(each) ?? []),
            ),
          ].sort(),
        };
      })
      .sort(byId);
  },
  driver: noting((history, observe) => {
    const configuration = configurationOf(history);
    const files = workspaceTerraform(configuration);
    const blocks = new Set(
      files
        .filter(({ path }) => /^[^/]+\.tf$/.test(path))
        .flatMap(({ content }) => blocksIn(content))
        .map((each) => JSON.stringify(each)),
    );
    const shown =
      history.settings || history.text ? [] : configuration.resources;
    const alone = shown.flatMap((resource) => {
      const page = resourceHcl(configuration, resource);

      return blocksIn(page.hcl).every((each) =>
        blocks.has(JSON.stringify(each)),
      ) &&
        blocksIn(page.hcl).filter(({ type }) => type === 'resource').length ===
          1 &&
        page.files.every((each) =>
          files.some(
            ({ path, content }) =>
              path === each.path && content === each.content,
          ),
        )
        ? []
        : [nameOf(resource)];
    });

    observe('written otherwise on its own', alone);
    observe(
      'applied',
      readModule(files.filter(({ path }) => path !== '.gitignore'))
        .map((each) => ({
          ...each,
          settings: filled(each.type, each.settings),
        }))
        .sort(byId),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'Terraform reads it', seen(observations, 'error'), null) ??
    differs(
      'applied',
      'each resource is there once, as it is now',
      seen(observations, 'applied'),
      expected,
    ) ??
    differs(
      'written otherwise on its own',
      'a resource on its own is written as in the export',
      seen(observations, 'written otherwise on its own'),
      [],
    ) ??
    pass,
  calibrations: [
    {
      name: 'Terraform refuses it',
      law: 'Terraform reads it',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is there',
      law: 'each resource is there once, as it is now',
      history: { enumerated: 1 },
      corrupt: saying('applied', []),
    },
    {
      name: 'a page shows something else',
      law: 'a resource on its own is written as in the export',
      history: { enumerated: 1 },
      corrupt: saying('written otherwise on its own', ['team core']),
    },
  ],
});
