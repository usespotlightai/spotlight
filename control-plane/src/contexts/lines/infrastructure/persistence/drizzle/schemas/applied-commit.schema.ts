import { timestamptz } from '@platform/persistence/drizzle/columns';
import { index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const appliedCommit = pgTable(
  'applied_commit',
  {
    lineId: text('line_id').notNull(),
    lineVersion: integer('line_version').notNull(),
    stationId: text('station_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    repository: text('repository').notNull(),
    sha: text('sha').notNull(),
    appliedAt: timestamptz('applied_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.lineId, table.lineVersion, table.stationId] }),
    index('applied_commit_station_idx').on(table.stationId, table.appliedAt),
  ],
);
