import { timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const usageLimitHold = pgTable(
  'usage_limit_hold',
  {
    workspaceId: text('workspace_id').notNull(),
    harness: text('harness').notNull(),
    since: timestamptz('since').notNull(),
    until: timestamptz('until').notNull(),
    strikes: integer('strikes').notNull(),
    probeRunId: text('probe_run_id'),
    probedAt: timestamptz('probed_at'),
    probePassedAt: timestamptz('probe_passed_at'),
    opensAt: timestamptz('opens_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.harness] }),
    check('usage_limit_hold_strikes_positive', sql`${table.strikes} >= 1`),
    check(
      'usage_limit_hold_passed_probe',
      sql`${table.probePassedAt} is null or ${table.probeRunId} is not null`,
    ),
    check(
      'usage_limit_hold_probe_whole',
      sql`(${table.probeRunId} is null) = (${table.probedAt} is null)`,
    ),
  ],
);
