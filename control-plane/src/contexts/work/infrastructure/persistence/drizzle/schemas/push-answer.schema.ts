import { timestamptz } from '@platform/persistence/drizzle/columns';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { boolean, index, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const pushAnswer = pgTable(
  'push_answer',
  {
    runId: text('run_id').notNull(),
    repository: text('repository').notNull(),
    ref: text('ref').notNull(),
    fromCommit: text('from_commit').notNull(),
    toCommit: text('to_commit').notNull(),
    taskId: text('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    denial: text('denial'),
    hooks: text('hooks').notNull(),
    once: boolean('once').notNull(),
    at: timestamptz('at').notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.runId,
        table.repository,
        table.ref,
        table.fromCommit,
        table.toCommit,
      ],
    }),
    index('push_answer_task_idx').on(table.taskId, table.at),
  ],
);
