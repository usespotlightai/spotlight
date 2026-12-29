import type { NotebookRevisionDto } from '@agents/application/dto/notebook.dto';
import { NotebookMapper } from '@agents/application/mappers/notebook.mapper';
import type { ListNotebookRevisionsQuery } from '@agents/application/queries/list-notebook-revisions.query';
import type { SeenAgents } from '@agents/application/services/seen-agents.service';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ListNotebookRevisionsHandler implements QueryHandlerPort<
  ListNotebookRevisionsQuery,
  readonly NotebookRevisionDto[] | null
> {
  constructor(
    private readonly agents: SeenAgents,
    private readonly notebooks: NotebookRepository,
  ) {}

  async execute(
    query: ListNotebookRevisionsQuery,
  ): Promise<readonly NotebookRevisionDto[] | null> {
    try {
      const seen = await this.agents.sharedWith(query.agentId, query.viewerId);

      return (
        seen &&
        (await this.notebooks.revisionsOf(seen.agent.id)).map((each) =>
          NotebookMapper.toRevision(each),
        )
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
