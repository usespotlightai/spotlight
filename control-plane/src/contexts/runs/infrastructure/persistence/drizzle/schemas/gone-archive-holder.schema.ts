import { timestamptz } from '@platform/persistence/drizzle/columns';
import { pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

// The working copies whose holder, the work that may continue them, is deleted. Their archives no later run restores.
export const goneArchiveHolder = pgTable(
  'gone_archive_holder',
  {
    workspaceId: text('workspace_id').notNull(),
    workingCopyKey: text('working_copy_key').notNull(),
    goneAt: timestamptz('gone_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.workingCopyKey] }),
  ],
);
