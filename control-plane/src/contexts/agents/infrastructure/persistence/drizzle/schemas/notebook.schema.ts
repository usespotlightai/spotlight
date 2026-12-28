import { NOTEBOOK_AUTHORS } from '@agents/domain/value-objects/notebook-author.vo';
import { timestamptz } from '@platform/persistence/drizzle/columns';
import { integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const notebook = pgTable('notebook', {
  agentId: text('agent_id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  // The number of the newest revision.
  version: integer('version').notNull(),
});

export const notebookRevision = pgTable(
  'notebook_revision',
  {
    agentId: text('agent_id')
      .notNull()
      .references(() => notebook.agentId, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    body: text('body').notNull(),
    authorKind: text('author_kind', { enum: NOTEBOOK_AUTHORS }).notNull(),
    authorId: text('author_id').notNull(),
    writtenAt: timestamptz('written_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.agentId, table.number] })],
);
