import type { NotebookDto } from '@agents/application/dto/notebook.dto';
import { NotebookMapper } from '@agents/application/mappers/notebook.mapper';
import type { ReadNotebookRevisionQuery } from '@agents/application/queries/read-notebook-revision.query';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadNotebookRevisionHandler implements QueryHandlerPort<
  ReadNotebookRevisionQuery,
  NotebookDto | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly notebooks: NotebookRepository,
  ) {}

  async execute(query: ReadNotebookRevisionQuery): Promise<NotebookDto | null> {
    try {
      const seen = await this.agents.sharedWith(query.agentId, query.viewerId);
      const revision =
        seen && (await this.notebooks.revision(seen.agent.id, query.revision));

      return revision && NotebookMapper.toDto(revision);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
