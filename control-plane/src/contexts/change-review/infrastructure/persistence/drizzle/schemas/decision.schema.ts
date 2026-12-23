import {
  DECISION_KINDS,
  type DecisionKind,
} from '@change-review/domain/entities/decision.entity';
import {
  DECISION_STATUSES,
  type DecisionStatusValue,
} from '@change-review/domain/value-objects/decision-status.vo';
import { timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const decisionKind = pgEnum('decision_kind', DECISION_KINDS);
export const decisionStatus = pgEnum('decision_status', DECISION_STATUSES);

export const decisionSet = pgTable(
  'decision_set',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    status: decisionStatus('status').$type<DecisionStatusValue>().notNull(),
    version: integer('version').notNull(),
  },
  (table) => [
    uniqueIndex('decision_set_task_idx').on(table.taskId),
    index('decision_set_workspace_idx').on(table.workspaceId),
  ],
);

export const decisionSetMerge = pgTable(
  'decision_set_merge',
  {
    setId: text('set_id')
      .notNull()
      .references(() => decisionSet.id, { onDelete: 'cascade' }),
    repository: text('repository').notNull(),
    commit: text('commit').notNull(),
    mergedAt: timestamptz('merged_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.setId, table.repository] }),
    index('decision_set_merge_repository_idx').on(
      table.repository,
      table.mergedAt,
    ),
  ],
);

// What the decisions of a task heard of its pull requests.
export const decisionSetPullRequest = pgTable(
  'decision_set_pull_request',
  {
    setId: text('set_id')
      .notNull()
      .references(() => decisionSet.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    closedAt: timestamptz('closed_at'),
    reopenedAt: timestamptz('reopened_at'),
    merged: boolean('merged').notNull(),
  },
  (table) => [primaryKey({ columns: [table.setId, table.url] })],
);

export const decision = pgTable(
  'decision',
  {
    id: text('id').primaryKey(),
    setId: text('set_id')
      .notNull()
      .references(() => decisionSet.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    kind: decisionKind('kind').$type<DecisionKind>().notNull(),
    title: text('title').notNull(),
    why: text('why').notNull(),
    alternatives: jsonb('alternatives').$type<string[]>().notNull(),
    paths: jsonb('paths').$type<string[]>().notNull(),
    /** The run whose agent recorded the decision; its journal holds `journal_steps`. */
    runId: text('run_id').notNull(),
    journalSteps: jsonb('journal_steps').$type<number[]>().notNull(),
    recordedAt: timestamptz('recorded_at'),
    /** The pull requests its task had when it was withdrawn. None while it stands. */
    withdrawnWith: jsonb('withdrawn_with')
      .$type<string[]>()
      .notNull()
      .default([]),
  },
  (table) => [
    check('decision_position_not_negative', sql`${table.position} >= 0`),
    uniqueIndex('decision_position_idx').on(table.setId, table.position),
    index('decision_paths_idx').using('gin', table.paths),
  ],
);

export const decisionDispute = pgTable(
  'decision_dispute',
  {
    id: text('id').primaryKey(),
    decisionId: text('decision_id')
      .notNull()
      .references(() => decision.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    disputedById: text('disputed_by_id').notNull(),
    reason: text('reason').notNull(),
    at: timestamptz('at').notNull(),
  },
  (table) => [index('decision_dispute_decision_idx').on(table.decisionId)],
);
