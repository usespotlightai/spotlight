import { timestamptz } from '@platform/persistence/drizzle/columns';
import { PROPOSAL_STATES } from '@work/domain/lifecycles/task-proposal.lifecycle';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core';

export const taskProposalState = pgEnum('task_proposal_state', PROPOSAL_STATES);

export const taskProposalSet = pgTable('task_proposal_set', {
  taskId: text('task_id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  version: integer('version').notNull().default(0),
});

export const taskProposal = pgTable(
  'task_proposal',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => taskProposalSet.taskId, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    runId: text('run_id').notNull(),
    proposedAt: timestamptz('proposed_at').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    base: text('base'),
    state: taskProposalState('state').notNull(),
    createdTaskId: text('created_task_id'),
    decidedAt: timestamptz('decided_at'),
    blockedBy: integer('blocked_by')
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    blockedByTasks: text('blocked_by_tasks')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    replacedBy: integer('replaced_by'),
    dismissedBecause: text('dismissed_because'),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.number] }),
    check('task_proposal_number_positive', sql`${table.number} >= 1`),
    check(
      'task_proposal_created_names_a_task',
      sql`(${table.state}::text = 'created') = (${table.createdTaskId} is not null)`,
    ),
    check(
      'task_proposal_only_dismissed_has_a_reason',
      sql`${table.dismissedBecause} is null or ${table.state}::text = 'dismissed'`,
    ),
    index('task_proposal_run_idx').on(table.taskId, table.runId),
  ],
);

export const taskProposalAttachment = pgTable(
  'task_proposal_attachment',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').notNull(),
    number: integer('number').notNull(),
    place: integer('place').notNull(),
    name: text('name').notNull(),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'task_proposal_attachment_proposal_fk',
      columns: [table.taskId, table.number],
      foreignColumns: [taskProposal.taskId, taskProposal.number],
    }).onDelete('cascade'),
    check(
      'task_proposal_attachment_place_not_negative',
      sql`${table.place} >= 0`,
    ),
    check(
      'task_proposal_attachment_size_not_negative',
      sql`${table.size} >= 0`,
    ),
    index('task_proposal_attachment_proposal_idx').on(
      table.taskId,
      table.number,
    ),
  ],
);
