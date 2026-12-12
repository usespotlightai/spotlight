import { timestamptz } from '@platform/persistence/drizzle/columns';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const pullRequestOpeningHold = pgTable(
  'pull_request_opening_hold',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    repository: text('repository').notNull(),
    runId: text('run_id').notNull(),
    stationId: text('station_id').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    until: timestamptz('until').notNull(),
    tries: integer('tries').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.repository] }),
    index('pull_request_opening_hold_until_idx').on(table.until),
  ],
);
