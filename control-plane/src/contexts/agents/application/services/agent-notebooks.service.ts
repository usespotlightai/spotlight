import type {
  NotebookAuthor as WrittenBy,
  NotebooksPort,
  NotebookView,
} from '@agents/application/ports/notebooks.port';
import { Notebook } from '@agents/domain/aggregates/notebook.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import { NotebookAuthor } from '@agents/domain/value-objects/notebook-author.vo';
import { NotebookBody } from '@agents/domain/value-objects/notebook-body.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

const authorOf = (by: WrittenBy): NotebookAuthor =>
  by.kind === 'run'
    ? NotebookAuthor.of({ kind: 'run', id: by.runId.value })
    : NotebookAuthor.of({ kind: 'person', id: by.userId.value });

export class AgentNotebooks implements NotebooksPort {
  constructor(
    private readonly agents: AgentRepository,
    private readonly notebooks: NotebookRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async current(agentId: AgentId): Promise<NotebookView | null> {
    const newest = (await this.notebooks.ofAgent(agentId))?.newest;

    return newest ? { revision: newest.number, body: newest.body.value } : null;
  }

  revise(written: {
    agentId: AgentId;
    base: number;
    body: string;
    by: WrittenBy;
  }): Promise<number> {
    return this.transaction.inTransaction(async () => {
      const revised = (await this.notebookOf(written.agentId)).revise({
        base: written.base,
        body: NotebookBody.of(written.body),
        by: authorOf(written.by),
        at: this.clock.now(),
      });

      await this.notebooks.save(revised);

      return revised.version;
    });
  }

  private async notebookOf(agentId: AgentId): Promise<Notebook> {
    const agent = await this.agents.locked(agentId);

    if (!agent) {
      throw new InconsistentStateError('notebook', 'has no agent any more');
    }

    return (
      (await this.notebooks.ofAgent(agentId)) ??
      Notebook.start(agentId, agent.workspaceId)
    );
  }
}
