import type { KeptServerDto } from '@runners/application/dto/kept-server.dto';
import type { ListSandboxKeptServersQuery } from '@runners/application/queries/sandbox-servers.queries';
import type { SandboxServers } from '@runners/application/services/sandbox-servers.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ListSandboxKeptServersHandler implements QueryHandlerPort<
  ListSandboxKeptServersQuery,
  readonly KeptServerDto[] | null
> {
  constructor(private readonly servers: SandboxServers) {}

  async execute(
    query: ListSandboxKeptServersQuery,
  ): Promise<readonly KeptServerDto[] | null> {
    try {
      return await this.servers.keptFor(query.sandboxId, query.token);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
