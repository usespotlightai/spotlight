import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { BuiltInIntegrationDto } from '@integrations/application/dto/built-in-integration.dto';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { ListBuiltInIntegrationsQuery } from '@integrations/application/queries/list-built-in-integrations.query';
import type { OfferedIntegrations } from '@integrations/application/services/offered-integrations.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ListBuiltInIntegrationsHandler implements QueryHandlerPort<
  ListBuiltInIntegrationsQuery,
  readonly BuiltInIntegrationDto[] | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly offered: OfferedIntegrations,
    private readonly defined: DefinedIntegrationsPort,
  ) {}

  async execute(
    query: ListBuiltInIntegrationsQuery,
  ): Promise<readonly BuiltInIntegrationDto[] | null> {
    try {
      const teamId = TeamId.of(query.teamId);

      if (
        !(await this.access.inWorkspaceOfTeam(
          teamId,
          UserId.of(query.viewerId),
        ))
      ) {
        return null;
      }

      const has = new Set(
        (await this.defined.ofTeam(teamId)).map((each) => each.integration),
      );

      return this.offered.all.map((each) => ({
        integration: each.key.value,
        name: each.name,
        added: has.has(each.key.value),
      }));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
