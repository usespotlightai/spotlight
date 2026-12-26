import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import { IntegrationNotFoundError } from '@integrations/domain/exceptions/integration-not-found.error';
import { TeamNotFoundError } from '@integrations/domain/exceptions/team-not-found.error';
import {
  ActsAs,
  type ActsAsKind,
} from '@integrations/domain/value-objects/acts-as.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ConnectingTo {
  readonly viewer: UserId;
  readonly teamId: TeamId;
  readonly workspaceId: WorkspaceId;
  readonly owner: ConnectionOwner;
  readonly integration: Integration;
  readonly definitionId: string;
}

// Who may connect whose account to which integration.
export class Connecting {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly defined: DefinedIntegrationsPort,
    private readonly runtime: IntegrationRuntimePort,
  ) {}

  async to(asked: {
    readonly teamId: string;
    readonly integration: string;
    readonly viewerId: string;
    readonly actsAs: ActsAsKind | null;
  }): Promise<ConnectingTo> {
    const viewer = UserId.of(asked.viewerId);
    const teamId = TeamId.of(asked.teamId);
    const key = IntegrationKey.of(asked.integration);
    const owner = ConnectionOwner.actingAs(ActsAs.chosen(asked.actsAs), viewer);
    const membership = await this.access.inWorkspaceOfTeam(teamId, viewer);

    if (!membership) {
      throw new TeamNotFoundError(teamId.value);
    }

    owner.assertConnectableBy(viewer, membership.isAdmin);

    const definitions = await this.defined.ofTeam(teamId);
    const integration = this.runtime
      .integrations(definitions)
      .find((each) => each.key.equals(key));
    const definition = definitions.find(
      (each) => each.integration === key.value,
    );

    if (!integration || !definition) {
      throw new IntegrationNotFoundError(key.value);
    }

    integration.assertTakesConnectionFrom(owner);

    return {
      viewer,
      teamId,
      workspaceId: membership.workspaceId,
      owner,
      integration,
      definitionId: definition.id,
    };
  }
}
