import type { NotebookDto } from '@agents/application/dto/notebook.dto';
import { NotebookMapper } from '@agents/application/mappers/notebook.mapper';
import type { ReadNotebookQuery } from '@agents/application/queries/read-notebook.query';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadNotebookHandler implements QueryHandlerPort<
  ReadNotebookQuery,
  NotebookDto | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly notebooks: NotebookRepository,
  ) {}

  async execute(query: ReadNotebookQuery): Promise<NotebookDto | null> {
    try {
      const seen = await this.agents.sharedWith(query.agentId, query.viewerId);

      return (
        seen &&
        NotebookMapper.toDto(
          (await this.notebooks.ofAgent(seen.agent.id))?.newest ?? null,
        )
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
