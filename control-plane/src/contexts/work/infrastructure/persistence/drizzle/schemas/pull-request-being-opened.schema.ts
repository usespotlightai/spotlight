import { timestamptz } from '@platform/persistence/drizzle/columns';
import { index, pgTable, text } from 'drizzle-orm/pg-core';

// By branch and not by task: a chat opens the pull request before its task exists.
export const pullRequestBeingOpened = pgTable(
  'pull_request_being_opened',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    repository: text('repository').notNull(),
    branch: text('branch').notNull(),
    since: timestamptz('since').notNull(),
  },
  (table) => [
    index('pull_request_being_opened_branch_idx').on(
      table.workspaceId,
      table.repository,
      table.branch,
    ),
    index('pull_request_being_opened_since_idx').on(table.since),
  ],
);
