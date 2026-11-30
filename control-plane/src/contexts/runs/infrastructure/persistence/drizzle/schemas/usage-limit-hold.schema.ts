import { timestamptz } from '@platform/persistence/drizzle/columns';
import { boolean, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

// A harness account of a workspace that hit its usage limit. Until it resets, no run of that harness in the workspace is claimed or given a runner.
export const usageLimitHold = pgTable(
  'usage_limit_hold',
  {
    workspaceId: text('workspace_id').notNull(),
    harness: text('harness').notNull(),
    // What the harness said, such as "You've hit your weekly limit · resets 3pm (UTC)".
    message: text('message').notNull(),
    // When the limit resets, and whether the harness named that time or Spotlight chose a short hold.
    resetsAt: timestamptz('resets_at').notNull(),
    resetKnown: boolean('reset_known').notNull(),
    // When a run first hit this limit, and which run.
    hitAt: timestamptz('hit_at').notNull(),
    runId: text('run_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.harness] })],
);
