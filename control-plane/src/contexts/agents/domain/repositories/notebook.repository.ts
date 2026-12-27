import type {
  Notebook,
  NotebookRevision,
} from '@agents/domain/aggregates/notebook.aggregate';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export const NOTEBOOK_REPOSITORY = Symbol('NOTEBOOK_REPOSITORY');

export interface NotebookRepository {
  // Null before the first revision.
  ofAgent(agentId: AgentId): Promise<Notebook | null>;

  // Newest first.
  revisionsOf(agentId: AgentId): Promise<readonly NotebookRevision[]>;

  revision(agentId: AgentId, number: number): Promise<NotebookRevision | null>;

  save(notebook: Notebook): Promise<void>;

  removeOf(agentId: AgentId): Promise<void>;
}
