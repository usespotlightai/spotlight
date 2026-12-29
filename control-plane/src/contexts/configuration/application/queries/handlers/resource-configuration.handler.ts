import type { AgentRecordsPort } from '@agents/application/ports/agent-records.port';
import type {
  ExportableKind,
  ExportableResourceConfigurationDto,
} from '@configuration/application/dto/exportable-configuration.dto';
import type { ExportableMemorySetsPort } from '@configuration/application/ports/exportable-memory-sets.port';
import type { HarnessProfileResourcesPort } from '@configuration/application/ports/harness-profile-resources.port';
import type { HookConfigsPort } from '@configuration/application/ports/hook-configs.port';
import type { IntegrationConfigsPort } from '@configuration/application/ports/integration-configs.port';
import type { SkillResourcesPort } from '@configuration/application/ports/skill-resources.port';
import type { ResourceConfigurationQuery } from '@configuration/application/queries/resource-configuration.query';
import type { ExportableConfigurations } from '@configuration/application/services/exportable-configurations.service';
import type { TeamJudgeRepository } from '@configuration/domain/repositories/team-judge.repository';
import { HarnessProfileId } from '@configuration/domain/value-objects/harness-profile-id.vo';
import { SkillDefinitionId } from '@configuration/domain/value-objects/skill-definition-id.vo';
import { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import type { OidcTrustConfigurationPort } from '@identity/application/ports/oidc-trust-configuration.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { LineResourcesPort } from '@lines/application/ports/line-resources.port';
import type { RunnerConfigurationPort } from '@runners/application/ports/runner-configuration.port';
import type { SecretConfigurationPort } from '@secrets/application/ports/secret-configuration.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface OnTeam {
  readonly teamId: TeamId;
}

interface InWorkspace {
  readonly workspaceId: WorkspaceId;
}

export class ResourceConfigurationHandler implements QueryHandlerPort<
  ResourceConfigurationQuery,
  ExportableResourceConfigurationDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly workspaces: WorkspaceReaderPort,
    private readonly teams: TeamDirectoryPort,
    private readonly lines: LineResourcesPort,
    private readonly skills: SkillResourcesPort,
    private readonly memorySets: ExportableMemorySetsPort,
    private readonly integrations: IntegrationConfigsPort,
    private readonly hooks: HookConfigsPort,
    private readonly profiles: HarnessProfileResourcesPort,
    private readonly secrets: SecretConfigurationPort,
    private readonly runners: RunnerConfigurationPort,
    private readonly oidcTrusts: OidcTrustConfigurationPort,
    private readonly configurations: ExportableConfigurations,
    private readonly judges: TeamJudgeRepository,
    private readonly agents: AgentRecordsPort,
  ) {}

  async execute(
    query: ResourceConfigurationQuery,
  ): Promise<ExportableResourceConfigurationDto | null> {
    try {
      const workspaceId = await this.workspaceOf(query.kind, query.id);
      const permissions =
        workspaceId &&
        (await this.access.permissionsIn(workspaceId, query.principal));
      const workspace =
        permissions &&
        (await this.workspaces.profileOf(permissions.workspaceId));

      if (!workspace) {
        return null;
      }

      const configuration = await this.configurations.of(workspace);
      const resource = configuration.resources.find(
        (each) => each.kind === query.kind && each.id === query.id,
      );

      return resource ? { configuration, resource } : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async workspaceOf(
    kind: ExportableKind,
    id: string,
  ): Promise<WorkspaceId | null> {
    switch (kind) {
      case 'workspace':
        return WorkspaceId.of(id);
      case 'team':
        return this.teamWorkspaceOf({ teamId: TeamId.of(id) });
      case 'line':
        return this.teamWorkspaceOf(await this.lines.withId(LineId.of(id)));
      case 'skill':
        return this.teamWorkspaceOf(
          await this.skills.withId(SkillDefinitionId.of(id)),
        );
      case 'memory-set':
        return this.teamWorkspaceOf(await this.memorySets.withId(id));
      case 'integration':
        return this.teamWorkspaceOf(await this.integrations.withId(id));
      case 'hook':
        return this.teamWorkspaceOf(await this.hooks.withId(id));
      case 'harness-profile':
        return this.teamWorkspaceOf(
          await this.profiles.withId(HarnessProfileId.of(id)),
        );
      case 'team-judge':
        return this.teamWorkspaceOf(
          await this.judges.withId(TeamJudgeId.of(id)),
        );
      case 'agent':
        return this.workspaceOfAgent(AgentId.of(id));
      case 'secret':
        return workspaceIdOf(await this.secrets.withId(id));
      case 'oidc-trust':
        return workspaceIdOf(await this.oidcTrusts.withId(id));
      case 'runner-trust':
        return workspaceIdOf(await this.runners.trustWithId(id));
      case 'runner-pool':
        return workspaceIdOf(await this.runners.poolWithId(id));
      case 'egress':
        return workspaceIdOf(await this.runners.egressWithId(id));
      case 'workspace-runners':
        return workspaceIdOf(await this.runners.workspaceRunnersWithId(id));
    }
  }

  private async workspaceOfAgent(id: AgentId): Promise<WorkspaceId | null> {
    const agent = await this.agents.withId(id);

    return agent && this.teamWorkspaceOf({ teamId: TeamId.of(agent.teamId) });
  }

  private async teamWorkspaceOf(
    resource: OnTeam | null,
  ): Promise<WorkspaceId | null> {
    return resource
      ? ((await this.teams.find(resource.teamId))?.workspaceId ?? null)
      : null;
  }
}

const workspaceIdOf = (resource: InWorkspace | null): WorkspaceId | null =>
  resource?.workspaceId ?? null;
