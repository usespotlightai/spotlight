import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { WorkspaceRunnersResourceDto } from '@runners/application/dto/runner-resource.dto';
import { RunnerResourceMapper } from '@runners/application/mappers/runner-resource.mapper';
import type { RunnerResourcesPort } from '@runners/application/ports/runner-resources.port';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import type { ReadWorkspaceRunnersQuery } from '@runners/application/queries/runner-resource.queries';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadWorkspaceRunnersHandler implements QueryHandlerPort<
  ReadWorkspaceRunnersQuery,
  WorkspaceRunnersResourceDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly resources: RunnerResourcesPort,
    private readonly stores: WorkingCopyStoresPort,
  ) {}

  async execute(
    query: ReadWorkspaceRunnersQuery,
  ): Promise<WorkspaceRunnersResourceDto | null> {
    try {
      const record = await this.resources.workspaceRunnersWithId(
        query.workspaceRunnersId,
      );
      const permissions = record
        ? await this.access.permissionsIn(record.workspaceId, query.principal)
        : null;

      return record && permissions
        ? RunnerResourceMapper.workspaceRunners(
            record,
            permissions.slug,
            await this.resources.credentialSourceKeysIn(record.workspaceId),
            await this.stores.keptIn(record.workspaceId),
          )
        : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
