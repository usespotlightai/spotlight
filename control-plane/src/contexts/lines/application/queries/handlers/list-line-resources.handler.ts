import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { LineResourceDto } from '@lines/application/dto/line-resource.dto';
import type { KeptWorkingCopyStoresPort } from '@lines/application/ports/kept-working-copy-stores.port';
import type { LineResourcesPort } from '@lines/application/ports/line-resources.port';
import type { ListLineResourcesQuery } from '@lines/application/queries/list-line-resources.query';
import type { LineViews } from '@lines/application/services/line-views.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ListLineResourcesHandler implements QueryHandlerPort<
  ListLineResourcesQuery,
  readonly LineResourceDto[] | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly resources: LineResourcesPort,
    private readonly views: LineViews,
    private readonly stores: KeptWorkingCopyStoresPort,
  ) {}

  async execute(
    query: ListLineResourcesQuery,
  ): Promise<readonly LineResourceDto[] | null> {
    try {
      const workspace = await this.access.permissionsIn(
        WorkspaceId.of(query.workspaceId),
        query.principal,
      );

      if (!workspace) {
        return null;
      }

      const teams = await this.teams.inWorkspace(workspace.workspaceId);
      const keys = new Map(teams.map((team) => [team.id.value, team.key]));
      const resources = await this.resources.ofTeams(
        teams.map((team) => team.id),
      );

      const kept = await this.stores.keptIn(workspace.workspaceId);
      const lines = await this.views.linesOf(teams.map((team) => team.id));

      return resources.flatMap((each) => {
        const key = keys.get(each.teamId.value);

        return key === undefined
          ? []
          : [this.views.onTeam(each, key, kept, lines.get(each.id) ?? null)];
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
