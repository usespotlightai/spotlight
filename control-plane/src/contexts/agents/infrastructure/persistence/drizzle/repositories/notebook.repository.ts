import {
  Notebook,
  type NotebookRevision,
} from '@agents/domain/aggregates/notebook.aggregate';
import { NotebookChangedError } from '@agents/domain/exceptions/notebook-changed.error';
import type { NotebookRepository } from '@agents/domain/repositories/notebook.repository';
import { NotebookAuthor } from '@agents/domain/value-objects/notebook-author.vo';
import { NotebookBody } from '@agents/domain/value-objects/notebook-body.vo';
import {
  notebook,
  notebookRevision,
} from '@agents/infrastructure/persistence/drizzle/schemas/notebook.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, desc, eq } from 'drizzle-orm';

const MOST_LISTED = 100;

const revisionOf = (
  row: typeof notebookRevision.$inferSelect,
): NotebookRevision => ({
  number: row.number,
  body: NotebookBody.of(row.body),
  by: NotebookAuthor.of({ kind: row.authorKind, id: row.authorId }),
  at: row.writtenAt,
});

@Injectable()
export class DrizzleNotebooks implements NotebookRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async ofAgent(agentId: AgentId): Promise<Notebook | null> {
    const row = firstOf(
      await this.context.db
        .select({ of: notebook, newest: notebookRevision })
        .from(notebook)
        .innerJoin(
          notebookRevision,
          and(
            eq(notebookRevision.agentId, notebook.agentId),
            eq(notebookRevision.number, notebook.version),
          ),
        )
        .where(eq(notebook.agentId, agentId.value)),
    );

    return row
      ? Notebook.rehydrate({
          agentId,
          workspaceId: WorkspaceId.of(row.of.workspaceId),
          newest: revisionOf(row.newest),
        })
      : null;
  }

  async revisionsOf(agentId: AgentId): Promise<readonly NotebookRevision[]> {
    const rows = await this.context.db
      .select()
      .from(notebookRevision)
      .where(eq(notebookRevision.agentId, agentId.value))
      .orderBy(desc(notebookRevision.number))
      .limit(MOST_LISTED);

    return rows.map(revisionOf);
  }

  async revision(
    agentId: AgentId,
    number: number,
  ): Promise<NotebookRevision | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(notebookRevision)
        .where(
          and(
            eq(notebookRevision.agentId, agentId.value),
            eq(notebookRevision.number, number),
          ),
        ),
    );

    return row ? revisionOf(row) : null;
  }

  async save(saved: Notebook): Promise<void> {
    const { newest } = saved;

    if (saved.isDeleted) {
      await this.deleted(saved);

      return;
    }

    if (!newest || !saved.hasEvents) {
      return;
    }

    await this.context.inTransaction(async () => {
      const agentId = saved.agentId.value;
      const written =
        newest.number === 1
          ? await this.context.db
              .insert(notebook)
              .values({
                agentId,
                workspaceId: saved.workspaceId.value,
                version: 1,
              })
              .onConflictDoNothing()
              .returning({ agentId: notebook.agentId })
          : await this.context.db
              .update(notebook)
              .set({ version: newest.number })
              .where(
                and(
                  eq(notebook.agentId, agentId),
                  eq(notebook.version, newest.number - 1),
                ),
              )
              .returning({ agentId: notebook.agentId });

      if (written.length === 0) {
        throw new NotebookChangedError(newest.number);
      }

      await this.context.db.insert(notebookRevision).values({
        agentId,
        number: newest.number,
        body: newest.body.value,
        authorKind: newest.by.kind,
        authorId: newest.by.id,
        writtenAt: newest.at,
      });
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async deleted(saved: Notebook): Promise<void> {
    const deleted = await this.context.db
      .delete(notebook)
      .where(
        and(
          eq(notebook.agentId, saved.agentId.value),
          eq(notebook.version, saved.version),
        ),
      )
      .returning({ agentId: notebook.agentId });

    if (deleted.length === 0) {
      throw new NotebookChangedError(saved.version);
    }
  }
}
