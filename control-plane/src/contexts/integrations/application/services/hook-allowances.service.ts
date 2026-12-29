import type { HookTokensPort } from '@integrations/application/ports/hook-tokens.port';
import type { OutboundHostsPort } from '@integrations/application/ports/outbound-hosts.port';
import type { WorkspaceHostsPort } from '@integrations/application/ports/workspace-hosts.port';
import type { IntegrationDefinitionRepository } from '@integrations/domain/repositories/integration-definition.repository';
import type { HookAllowances } from '@integrations/domain/services/hook-allowances';
import type { HostAllowList } from '@shared-kernel/domain/value-objects/host-allow-list.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class HookAllowancesService {
  constructor(
    private readonly integrations: IntegrationDefinitionRepository,
    private readonly tokens: HookTokensPort,
    private readonly hosts: OutboundHostsPort,
    private readonly workspaceHosts: WorkspaceHostsPort,
  ) {}

  // Reads on a connection of its own, so ask before a transaction, never in one that holds a lock others wait for.
  hostsOf(workspaceId: WorkspaceId): Promise<HostAllowList> {
    return this.workspaceHosts.fresh(workspaceId);
  }

  async onTeam(
    teamId: TeamId,
    workspaceHosts: HostAllowList,
  ): Promise<HookAllowances> {
    const provided = (await this.integrations.ofTeam(teamId)).flatMap(
      (each) => each.tools,
    );

    return {
      provided,
      signsTokens: this.tokens.signs,
      allowsHost: (host) =>
        this.hosts.allows(host) && workspaceHosts.allows(host),
    };
  }
}
