import type { AgentRecordsPort } from '@agents/application/ports/agent-records.port';
import { JUNO } from '@configuration/application/juno.fake-spec';
import type {
  ExportableMemorySet,
  ExportableMemorySetsPort,
} from '@configuration/application/ports/exportable-memory-sets.port';
import type {
  HarnessProfileRecord,
  HarnessProfileResourcesPort,
} from '@configuration/application/ports/harness-profile-resources.port';
import type {
  HookConfig,
  HookConfigsPort,
} from '@configuration/application/ports/hook-configs.port';
import type { IntegrationConfigsPort } from '@configuration/application/ports/integration-configs.port';
import type { SkillResourcesPort } from '@configuration/application/ports/skill-resources.port';
import type { TerraformProviderPinPort } from '@configuration/application/ports/terraform-provider-pin.port';
import { ResourceConfigurationHandler } from '@configuration/application/queries/handlers/resource-configuration.handler';
import { WorkspaceConfigurationHandler } from '@configuration/application/queries/handlers/workspace-configuration.handler';
import { ResourceConfigurationQuery } from '@configuration/application/queries/resource-configuration.query';
import { WorkspaceConfigurationQuery } from '@configuration/application/queries/workspace-configuration.query';
import { ExportableConfigurations } from '@configuration/application/services/exportable-configurations.service';
import type { HarnessProfileViews } from '@configuration/application/services/harness-profile-views.service';
import { TeamJudge } from '@configuration/domain/aggregates/team-judge.aggregate';
import type { TeamJudgeRepository } from '@configuration/domain/repositories/team-judge.repository';
import { HarnessProfileId } from '@configuration/domain/value-objects/harness-profile-id.vo';
import { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import { ProfileSettings } from '@configuration/domain/value-objects/profile-settings.vo';
import { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import type {
  OidcTrustConfigurationPort,
  OidcTrustView,
} from '@identity/application/ports/oidc-trust-configuration.port';
import type {
  TeamDirectoryPort,
  TeamProfile,
} from '@identity/application/ports/team-directory.port';
import type {
  WorkspaceAccessPort,
  WorkspacePermissions,
} from '@identity/application/ports/workspace-access.port';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type {
  LineRecord,
  LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import type { RunnerConfigurationPort } from '@runners/application/ports/runner-configuration.port';
import type { SecretConfigurationPort } from '@secrets/application/ports/secret-configuration.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TokenPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const PIN: TerraformProviderPinPort = {
  source: 'usespotlightai/spotlight',
  version: '0.1.0-rc.11',
};

const READ_TOKEN = TokenPrincipal.of({
  grant: { tokenKey: 'token_1' },
  workspaceId: WORKSPACE,
  issuedBy: UserId.of('user_1'),
});

const teamOf = (id: string, key: string): TeamProfile => ({
  id: TeamId.of(id),
  workspaceId: WORKSPACE,
  key,
  name: key.toUpperCase(),
  members: [],
});

const CORE = teamOf('team_core', 'core');

const OPS = teamOf('team_ops', 'ops');

const secretOf = (id: string, name: string) => ({
  id,
  address: name,
  workspaceId: WORKSPACE,
  name,
  bindings: [],
  sandbox: null,
  valueVersion: 1,
});

const TRUST = {
  id: 'trust_1',
  address: 'cluster',
  workspaceId: WORKSPACE,
  key: 'cluster',
  issuer: 'https://issuer.example',
  subject: 'runner',
  audience: 'spotlight',
  labels: [],
  workingCopies: null,
};

const OIDC_TRUST = {
  id: 'oidc_trust_1',
  address: 'github-main',
  workspaceId: WORKSPACE,
  key: 'github-main',
  issuer: 'https://token.actions.githubusercontent.com',
  audience: 'spotlight',
  subject: 'repo:acme/platform:ref:refs/heads/main',
  claims: { repository: 'acme/platform' },
  scopes: ['configure'],
  lifetimeMinutes: 15,
  description: 'Deploys the platform',
} satisfies OidcTrustView;

const POOL = {
  id: 'pool_1',
  address: 'burst',
  workspaceId: WORKSPACE,
  key: 'burst',
  labels: ['gpu'],
  maxRuns: 4,
  tokenVersion: 1,
  provision: null,
  workingCopies: {
    store: 's3://team-a',
    base: 'base-v1',
  },
};

const DECLARED = {
  id: 'declared_1',
  address: 'acme',
  workspaceId: WORKSPACE,
  trusts: ['cluster'],
  pools: ['burst'],
  workingCopies: { store: 'pando-eu' },
};

const handlers = (over: { permitted?: boolean } = {}) => {
  const access = partial<WorkspaceAccessPort>({
    permissionsIn: vi.fn(async () =>
      over.permitted === false
        ? null
        : partial<WorkspacePermissions>({
            workspaceId: WORKSPACE,
            slug: 'acme',
            configures: false,
            scopes: new Set(),
            isAdmin: false,
          }),
    ),
  });
  const workspaces = partial<WorkspaceReaderPort>({
    profileOf: vi.fn(async () => ({
      id: WORKSPACE.value,
      name: 'Acme',
      slug: 'acme',
      outboundHosts: [],
    })),
  });
  const teams = {
    find: vi.fn(
      async (id: TeamId) =>
        [OPS, CORE].find((each) => each.id.equals(id)) ?? null,
    ),
    inWorkspace: vi.fn(async () => [OPS, CORE]),
  } satisfies TeamDirectoryPort;
  const integrationOf = (
    id: string,
    team: TeamProfile,
    integration: string,
    definition: Readonly<Record<string, unknown>> = {},
  ) => ({
    id,
    address: `${team.key}/${integration}`,
    teamId: team.id,
    integration,
    definition,
    secretReferences: [],
  });
  const lineOf = (teamId: TeamId, key: string): LineRecord => ({
    id: `line_${key}`,
    version: 1,
    teamId,
    key,
    definition: {
      key,
      name: key,
      repositories: [],
      stations: [],
      reactions: [],
    },
  });
  const lines = {
    withId: vi.fn(async (id: LineId) =>
      id.value === 'line_delivery' ? lineOf(CORE.id, 'delivery') : null,
    ),
    at: vi.fn(async () => null),
    ofTeam: vi.fn(async (teamId: TeamId) =>
      teamId.equals(CORE.id)
        ? [lineOf(teamId, 'triage'), lineOf(teamId, 'delivery')]
        : [],
    ),
    ofTeams: vi.fn(async (teamIds: readonly TeamId[]) =>
      teamIds.some((each) => each.equals(CORE.id))
        ? [lineOf(CORE.id, 'triage'), lineOf(CORE.id, 'delivery')]
        : [],
    ),
  } satisfies LineResourcesPort;
  const skills = {
    withId: vi.fn(async () => null),
    at: vi.fn(async () => null),
    ofTeam: vi.fn(async (teamId: TeamId) =>
      teamId.equals(OPS.id)
        ? [
            {
              id: 'skill_1',
              version: 1,
              teamId,
              key: 'grafana',
              files: { 'SKILL.md': 'x' },
            },
          ]
        : [],
    ),
  } satisfies SkillResourcesPort;
  const memorySetOf = (
    id: string,
    line: string | null,
    station: string | null,
  ): ExportableMemorySet => ({
    id,
    teamId: CORE.id,
    line,
    station,
    source: null,
    files: { 'uploads-retry': 'Retry uploads once.' },
  });
  const memorySets = {
    withId: vi.fn(async (id: string) =>
      id === 'memory_set_delivery' ? memorySetOf(id, 'delivery', null) : null,
    ),
    ofTeam: vi.fn(async (teamId: TeamId) =>
      teamId.equals(CORE.id)
        ? [
            memorySetOf('memory_set_team', null, null),
            memorySetOf('memory_set_delivery', 'delivery', null),
            memorySetOf('memory_set_build', 'delivery', 'build'),
          ]
        : [],
    ),
  } satisfies ExportableMemorySetsPort;
  const integrations = {
    withId: vi.fn(async (id: string) =>
      id === 'integration_linear'
        ? integrationOf(id, OPS, 'linear', { integration: 'linear' })
        : null,
    ),
    ofTeam: vi.fn(async (teamId: TeamId) =>
      teamId.equals(CORE.id)
        ? [
            integrationOf('integration_slack', CORE, 'slack'),
            integrationOf('integration_linear_core', CORE, 'linear'),
          ]
        : teamId.equals(OPS.id)
          ? [
              integrationOf('integration_linear', OPS, 'linear', {
                integration: 'linear',
              }),
            ]
          : [],
    ),
    toolsOnAnyMarkAsPlanned: vi.fn(async () => []),
  } satisfies IntegrationConfigsPort;
  const hookOf = (id: string, team: TeamProfile, key: string): HookConfig => ({
    id,
    address: `${team.key}/${key}`,
    teamId: team.id,
    key,
    on: 'tool.used',
    match: { tools: [], lines: [], stations: [], repositories: [], paths: [] },
    when: null,
    vars: {},
    steps: [],
    brief: null,
    signing: null,
    failure: 'continue',
    timeoutSeconds: 10,
  });
  const hooks = {
    withId: vi.fn(async (id: string) =>
      id === 'hook_audit' ? hookOf(id, CORE, 'audit') : null,
    ),
    ofTeam: vi.fn(async (teamId: TeamId) =>
      teamId.equals(CORE.id) ? [hookOf('hook_audit', CORE, 'audit')] : [],
    ),
    mayFireAt: vi.fn(async () => []),
    readPlanned: vi.fn(async () => []),
    startingAt: vi.fn(async () => []),
  } satisfies HookConfigsPort;
  const profileOf = (id: string, key: string): HarnessProfileRecord => ({
    id,
    version: 1,
    teamId: CORE.id,
    key: ProfileKey.of(key),
    settings: ProfileSettings.fromRaw({
      permissions: { allow: [], ask: [], deny: [] },
      mcpServers: [],
      native: {},
      secrets: [],
      env: {},
    }),
  });
  const profiles = {
    withId: vi.fn(async (id: HarnessProfileId) =>
      id.value === 'profile_careful' ? profileOf(id.value, 'careful') : null,
    ),
    at: vi.fn(async () => null),
    ofTeam: vi.fn(async (teamId: TeamId) =>
      teamId.equals(CORE.id)
        ? [
            profileOf('profile_quick', 'quick'),
            profileOf('profile_careful', 'careful'),
          ]
        : [],
    ),
  } satisfies HarnessProfileResourcesPort;
  const profileViews = partial<HarnessProfileViews>({
    exported: vi.fn((record: HarnessProfileRecord, teamKey: string) => ({
      id: record.id,
      version: record.version,
      address: `${teamKey}/${record.key.value}`,
      teamId: record.teamId.value,
      key: record.key.value,
      permissions: { allow: [], ask: [], deny: [] },
      mcpServers: [],
      native: {},
      secrets: [],
      env: {},
      secretReferences: [],
      warnings: [],
    })),
  });
  const secrets = {
    in: vi.fn(async () => [
      secretOf('secret_2', 'SLACK_TOKEN'),
      secretOf('secret_1', 'LINEAR_API_KEY'),
    ]),
    withId: vi.fn(async (id: string) =>
      id === 'secret_1' ? secretOf('secret_1', 'LINEAR_API_KEY') : null,
    ),
  } satisfies SecretConfigurationPort;
  const runners = {
    in: vi.fn(async () => ({
      trusts: [TRUST],
      pools: [POOL],
      egresses: [],
      declared: DECLARED,
    })),
    trustWithId: vi.fn(async (id: string) => (id === TRUST.id ? TRUST : null)),
    poolWithId: vi.fn(async (id: string) => (id === POOL.id ? POOL : null)),
    egressWithId: vi.fn(async () => null),
    workspaceRunnersWithId: vi.fn(async (id: string) =>
      id === DECLARED.id ? DECLARED : null,
    ),
  } satisfies RunnerConfigurationPort;
  const oidcTrusts = {
    in: vi.fn(async () => [OIDC_TRUST]),
    withId: vi.fn(async (id: string) =>
      id === OIDC_TRUST.id ? OIDC_TRUST : null,
    ),
  } satisfies OidcTrustConfigurationPort;
  const JUDGE = TeamJudge.rehydrate({
    id: TeamJudgeId.of('judge_core'),
    teamId: CORE.id,
    choice: JudgeChoice.of({
      harness: HarnessId.of('claude-code'),
      profile: ProfileKey.of('careful'),
      model: HarnessModel.of('claude-opus-5-5'),
      effort: Effort.of('high'),
    }),
    version: 1,
  });
  const judges = {
    withId: vi.fn(async (id: TeamJudgeId) =>
      id.equals(JUDGE.id) ? JUDGE : null,
    ),
    ofTeam: vi.fn(async (teamId: TeamId) =>
      teamId.equals(CORE.id) ? JUDGE : null,
    ),
    save: vi.fn(async () => {}),
  } satisfies TeamJudgeRepository;
  const agents = {
    withId: vi.fn(async (id: AgentId) => (id.value === JUNO.id ? JUNO : null)),
    ofTeam: vi.fn(async (teamId: TeamId) =>
      teamId.equals(CORE.id) ? [JUNO] : [],
    ),
  } satisfies AgentRecordsPort;
  const configurations = new ExportableConfigurations(
    teams,
    lines,
    skills,
    memorySets,
    integrations,
    hooks,
    profiles,
    profileViews,
    judges,
    secrets,
    runners,
    oidcTrusts,
    PIN,
    agents,
    'https://app.dev.example',
  );

  return {
    access,
    workspace: new WorkspaceConfigurationHandler(
      access,
      workspaces,
      configurations,
    ),
    resource: new ResourceConfigurationHandler(
      access,
      workspaces,
      teams,
      lines,
      skills,
      memorySets,
      integrations,
      hooks,
      profiles,
      secrets,
      runners,
      oidcTrusts,
      configurations,
      judges,
      agents,
    ),
  };
};

describe('WorkspaceConfigurationHandler', () => {
  const exported = (over: Parameters<typeof handlers>[0] = {}) =>
    handlers(over).workspace.execute(
      new WorkspaceConfigurationQuery(WORKSPACE.value, READ_TOKEN),
    );

  it('contains the workspace, what it has itself, and each team with what it has', async () => {
    const configuration = await exported();

    expect(configuration?.workspaceId).toBe('ws_1');
    expect(configuration?.workspaceSlug).toBe('acme');
    expect(configuration?.provider).toEqual({
      source: 'usespotlightai/spotlight',
      version: '0.1.0-rc.11',
      url: 'https://app.dev.example',
    });
    expect(
      configuration?.resources
        .map((each) => `${each.kind} ${each.address}`)
        .sort(),
    ).toEqual(
      [
        'workspace acme',
        'secret LINEAR_API_KEY',
        'secret SLACK_TOKEN',
        'oidc-trust github-main',
        'runner-trust cluster',
        'runner-pool burst',
        'workspace-runners acme',
        'team core',
        'line core/delivery',
        'line core/triage',
        'memory-set core',
        'memory-set core/delivery',
        'memory-set core/delivery/build',
        'integration core/linear',
        'integration core/slack',
        'hook core/audit',
        'harness-profile core/careful',
        'harness-profile core/quick',
        'team-judge core',
        'agent core/juno',
        'team ops',
        'skill ops/grafana',
        'integration ops/linear',
      ].sort(),
    );
  });

  it('lets a token that may only read export', async () => {
    const { access, workspace } = handlers();

    expect(
      await workspace.execute(
        new WorkspaceConfigurationQuery(WORKSPACE.value, READ_TOKEN),
      ),
    ).not.toBeNull();
    expect(access.permissionsIn).toHaveBeenCalledWith(WORKSPACE, READ_TOKEN);
  });

  it('contains nothing for someone who may not read the workspace', async () => {
    expect(await exported({ permitted: false })).toBeNull();
  });
});

describe('ResourceConfigurationHandler', () => {
  const one = (
    kind: ResourceConfigurationQuery['kind'],
    id: string,
    over: Parameters<typeof handlers>[0] = {},
  ) =>
    handlers(over).resource.execute(
      new ResourceConfigurationQuery(kind, id, READ_TOKEN),
    );

  it.each([
    ['workspace', 'ws_1', 'acme'],
    ['team', 'team_ops', 'ops'],
    ['line', 'line_delivery', 'core/delivery'],
    ['memory-set', 'memory_set_delivery', 'core/delivery'],
    ['integration', 'integration_linear', 'ops/linear'],
    ['hook', 'hook_audit', 'core/audit'],
    ['harness-profile', 'profile_careful', 'core/careful'],
    ['team-judge', 'judge_core', 'core'],
    ['agent', JUNO.id, 'core/juno'],
    ['secret', 'secret_1', 'LINEAR_API_KEY'],
    ['oidc-trust', 'oidc_trust_1', 'github-main'],
    ['runner-trust', 'trust_1', 'cluster'],
    ['runner-pool', 'pool_1', 'burst'],
    ['workspace-runners', 'declared_1', 'acme'],
  ] as const)(
    'contains the %s with its whole workspace around it',
    async (kind, id, address) => {
      const found = await one(kind, id);

      expect(found?.resource).toMatchObject({ kind, id, address });
      expect(found?.configuration.resources).toContainEqual(found?.resource);
      expect(found?.configuration.workspaceSlug).toBe('acme');
    },
  );

  it('contains a pool with its labels, its limit, the token version it pulls with and where its hosts keep working copies', async () => {
    expect((await one('runner-pool', 'pool_1'))?.resource).toEqual({
      kind: 'runner-pool',
      ownedBy: 'workspace',
      id: 'pool_1',
      address: 'burst',
      key: 'burst',
      labels: ['gpu'],
      maxRuns: 4,
      tokenVersion: 1,
      provision: null,
      workingCopies: {
        store: 's3://team-a',
        base: 'base-v1',
      },
    });
  });

  it('contains the trusts and pools the workspace declares, and nothing more', async () => {
    const declared = (await one('workspace-runners', 'declared_1'))?.resource;

    expect(declared).toMatchObject({
      trusts: ['cluster'],
      pools: ['burst'],
      workingCopies: { store: 'pando-eu' },
    });
    expect(declared).not.toHaveProperty('runners');
  });

  it('contains nothing for someone who may not read the workspace', async () => {
    expect(await one('line', 'line_delivery', { permitted: false })).toBeNull();
  });

  it('contains nothing its workspace does not have', async () => {
    expect(await one('skill', 'skill_gone')).toBeNull();
    expect(await one('runner-pool', 'pool_gone')).toBeNull();
  });
});
