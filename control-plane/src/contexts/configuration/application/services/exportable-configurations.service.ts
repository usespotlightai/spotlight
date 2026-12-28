import type { AgentRecordsPort } from '@agents/application/ports/agent-records.port';
import type {
  ExportableConfigurationDto,
  ExportableResourceDto,
} from '@configuration/application/dto/exportable-configuration.dto';
import { ExportableResourceMapper } from '@configuration/application/mappers/exportable-resource.mapper';
import { TeamJudgeMapper } from '@configuration/application/mappers/team-judge.mapper';
import type { ExportableMemorySetsPort } from '@configuration/application/ports/exportable-memory-sets.port';
import type { HarnessProfileResourcesPort } from '@configuration/application/ports/harness-profile-resources.port';
import type { HookConfigsPort } from '@configuration/application/ports/hook-configs.port';
import type { IntegrationConfigsPort } from '@configuration/application/ports/integration-configs.port';
import type { SkillResourcesPort } from '@configuration/application/ports/skill-resources.port';
import type { TerraformProviderPinPort } from '@configuration/application/ports/terraform-provider-pin.port';
import type { HarnessProfileViews } from '@configuration/application/services/harness-profile-views.service';
import type { TeamJudgeRepository } from '@configuration/domain/repositories/team-judge.repository';
import type { OidcTrustConfigurationPort } from '@identity/application/ports/oidc-trust-configuration.port';
import type {
  TeamDirectoryPort,
  TeamProfile,
} from '@identity/application/ports/team-directory.port';
import type { WorkspaceProfile } from '@identity/application/ports/workspace-reader.port';
import type { LineResourcesPort } from '@lines/application/ports/line-resources.port';
import type { RunnerConfigurationPort } from '@runners/application/ports/runner-configuration.port';
import type { SecretConfigurationPort } from '@secrets/application/ports/secret-configuration.port';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ExportableConfigurations {
  constructor(
    private readonly teams: TeamDirectoryPort,
    private readonly lines: LineResourcesPort,
    private readonly skills: SkillResourcesPort,
    private readonly memorySets: ExportableMemorySetsPort,
    private readonly integrations: IntegrationConfigsPort,
    private readonly hooks: HookConfigsPort,
    private readonly profiles: HarnessProfileResourcesPort,
    private readonly profileViews: HarnessProfileViews,
    private readonly judges: TeamJudgeRepository,
    private readonly secrets: SecretConfigurationPort,
    private readonly runners: RunnerConfigurationPort,
    private readonly oidcTrusts: OidcTrustConfigurationPort,
    private readonly pin: TerraformProviderPinPort,
    private readonly agents: AgentRecordsPort,
    private readonly spotlightUrl: string,
  ) {}

  async of(workspace: WorkspaceProfile): Promise<ExportableConfigurationDto> {
    const workspaceId = WorkspaceId.of(workspace.id);
    const [teams, secrets, runners, oidcTrusts] = await Promise.all([
      this.teams.inWorkspace(workspaceId),
      this.secrets.in(workspaceId),
      this.runners.in(workspaceId),
      this.oidcTrusts.in(workspaceId),
    ]);
    const teamOwned = await Promise.all(
      teams.map((team) => this.ownedByTeam(team)),
    );

    return {
      workspaceId: workspace.id,
      workspaceSlug: workspace.slug,
      provider: {
        source: this.pin.source,
        version: this.pin.version,
        url: this.spotlightUrl,
      },
      resources: [
        ExportableResourceMapper.workspace(workspace),
        ...secrets.map((each) => ExportableResourceMapper.secret(each)),
        ...oidcTrusts.map((each) => ExportableResourceMapper.oidcTrust(each)),
        ...runners.trusts.map((each) => ExportableResourceMapper.trust(each)),
        ...runners.egresses.map((each) =>
          ExportableResourceMapper.egress(each),
        ),
        ...runners.pools.map((each) => ExportableResourceMapper.pool(each)),
        ...(runners.declared
          ? [ExportableResourceMapper.declared(runners.declared)]
          : []),
        ...teamOwned.flat(),
      ],
    };
  }

  private async ownedByTeam(
    team: TeamProfile,
  ): Promise<readonly ExportableResourceDto[]> {
    const [
      lines,
      skills,
      memorySets,
      integrations,
      hooks,
      profiles,
      judge,
      agents,
    ] = await Promise.all([
      this.lines.ofTeam(team.id),
      this.skills.ofTeam(team.id),
      this.memorySets.ofTeam(team.id),
      this.integrations.ofTeam(team.id),
      this.hooks.ofTeam(team.id),
      this.profiles.ofTeam(team.id),
      this.judges.ofTeam(team.id),
      this.agents.ofTeam(team.id),
    ]);

    return [
      ExportableResourceMapper.team(team),
      ...lines.map((each) => ExportableResourceMapper.line(team.key, each)),
      ...skills.map((each) => ExportableResourceMapper.skill(team.key, each)),
      ...memorySets.map((each) =>
        ExportableResourceMapper.memorySet(team.key, each),
      ),
      ...integrations.map((each) =>
        ExportableResourceMapper.integration(team.key, each),
      ),
      ...hooks.map((each) => ExportableResourceMapper.hook(team.key, each)),
      ...profiles.map((each) =>
        ExportableResourceMapper.profile(
          team.key,
          this.profileViews.exported(each, team.key),
        ),
      ),
      ...(judge
        ? [
            ExportableResourceMapper.judge(
              team.key,
              TeamJudgeMapper.toResource(judge, team.key),
            ),
          ]
        : []),
      ...agents.map((each) => ExportableResourceMapper.agent(team.key, each)),
    ];
  }
}
