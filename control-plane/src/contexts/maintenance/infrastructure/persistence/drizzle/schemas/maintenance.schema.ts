import { PATTERN_STATES } from '@maintenance/domain/aggregates/correction-pattern.aggregate';
import { CORRECTION_SOURCES } from '@maintenance/domain/value-objects/correction-source';
import { CHECK_OUTCOMES } from '@maintenance/domain/value-objects/history-check';
import { PATTERN_TYPES } from '@maintenance/domain/value-objects/pattern-type';
import { amount, timestamptz } from '@platform/persistence/drizzle/columns';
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

export const correctionSource = pgEnum('correction_source', CORRECTION_SOURCES);
export const patternType = pgEnum('pattern_type', PATTERN_TYPES);
export const patternState = pgEnum('pattern_state', PATTERN_STATES);
export const patternRouteKind = pgEnum('pattern_route', [
  'task',
  'search',
  'memory',
]);
export const classificationVerdict = pgEnum('correction_verdict', [
  'none',
  'pattern',
]);

export interface CheckedCorrectionColumn {
  readonly correctionId: string;
  readonly outcome: (typeof CHECK_OUTCOMES)[number];
  readonly paths: readonly string[];
  readonly pathsOmitted: number;
}

export const correction = pgTable(
  'correction',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    taskId: text('task_id').notNull(),
    runId: text('run_id').notNull(),
    source: correctionSource('source').notNull(),
    key: text('key').notNull(),
    text: text('text'),
    repository: text('repository'),
    path: text('path'),
    lineStart: integer('line_start'),
    lineEnd: integer('line_end'),
    pairRepository: text('pair_repository'),
    before: text('before'),
    after: text('after'),
    notePosition: integer('note_position'),
    authorId: text('author_id'),
    at: timestamptz('at').notNull(),
    verdict: classificationVerdict('verdict'),
    patternKey: text('pattern_key'),
    patternSummary: text('pattern_summary'),
    patternType: patternType('pattern_type'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('correction_task_key_idx').on(table.taskId, table.key),
    index('correction_station_at_idx').on(table.stationId, table.at),
    index('correction_team_idx').on(table.teamId),
    index('correction_line_idx').on(table.lineId),
    index('correction_workspace_idx').on(table.workspaceId),
    check(
      'correction_pair_whole',
      sql`(${table.before} is null) = (${table.after} is null) and (${table.before} is null) = (${table.pairRepository} is null)`,
    ),
    check(
      'correction_pattern_classified',
      sql`(${table.verdict} = 'pattern') = (${table.patternKey} is not null)`,
    ),
  ],
);

export const correctionPattern = pgTable(
  'correction_pattern',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    key: text('key').notNull(),
    summary: text('summary').notNull(),
    type: patternType('type').notNull(),
    state: patternState('state').notNull(),
    routeKind: patternRouteKind('route_kind'),
    routeTaskId: text('route_task_id'),
    routeMemoryId: text('route_memory_id'),
    surfacedAt: timestamptz('surfaced_at'),
    fixingSince: timestamptz('fixing_since'),
    searchClaimedAt: timestamptz('search_claimed_at'),
    dismissedBy: text('dismissed_by'),
    dismissedAt: timestamptz('dismissed_at'),
    dismissedUntil: timestamptz('dismissed_until'),
    checkCommand: text('check_command'),
    checkedAt: timestamptz('checked_at'),
    checkResults: jsonb('check_results').$type<CheckedCorrectionColumn[]>(),
    filedCount: integer('filed_count').notNull().default(0),
    mergedCount: integer('merged_count').notNull().default(0),
    closedCount: integer('closed_count').notNull().default(0),
    dismissedCount: integer('dismissed_count').notNull().default(0),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('correction_pattern_line_key_idx').on(table.lineId, table.key),
    index('correction_pattern_route_task_idx').on(table.routeTaskId),
    index('correction_pattern_team_idx').on(table.teamId),
    index('correction_pattern_workspace_idx').on(table.workspaceId),
    check(
      'correction_pattern_dismissal_whole',
      sql`(${table.state} = 'dismissed') = (${table.dismissedUntil} is not null)`,
    ),
    check(
      'correction_pattern_search_claim_while_surfaced',
      sql`${table.searchClaimedAt} is null or ${table.state} = 'surfaced'`,
    ),
  ],
);

export const patternMember = pgTable(
  'pattern_member',
  {
    patternId: text('pattern_id')
      .notNull()
      .references(() => correctionPattern.id, { onDelete: 'cascade' }),
    correctionId: text('correction_id').notNull(),
    taskId: text('task_id').notNull(),
    stationId: text('station_id').notNull(),
    at: timestamptz('at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.patternId, table.correctionId] }),
    index('pattern_member_correction_idx').on(table.correctionId),
    index('pattern_member_task_idx').on(table.taskId),
  ],
);

export const taskGrouping = pgTable(
  'task_grouping',
  {
    taskId: text('task_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    round: integer('round').notNull(),
    pending: boolean('pending').notNull(),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('task_grouping_due_idx').on(table.pending, table.jobDueAt),
    index('task_grouping_team_idx').on(table.teamId),
    index('task_grouping_line_idx').on(table.lineId),
    check(
      'task_grouping_counts_not_negative',
      sql`${table.round} >= 1 and ${table.jobAttempts} >= 0`,
    ),
  ],
);

export const groupingSpend = pgTable(
  'grouping_spend',
  {
    teamId: text('team_id').notNull(),
    month: text('month').notNull(),
    workspaceId: text('workspace_id').notNull(),
    spentUsd: amount('spent_usd').notNull(),
    sessions: integer('sessions').notNull().default(0),
    unpriced: integer('unpriced').notNull().default(0),
    estimated: integer('estimated').notNull().default(0),
    reserved: text('reserved')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.month] }),
    index('grouping_spend_workspace_idx').on(table.workspaceId),
  ],
);
