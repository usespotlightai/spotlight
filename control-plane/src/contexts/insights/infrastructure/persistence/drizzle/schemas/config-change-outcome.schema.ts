import { OUTCOME_BASELINES } from '@insights/domain/value-objects/change-measure';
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

export const configChangeOutcomeClosing = pgEnum(
  'config_change_outcome_closing',
  ['closed', 'superseded'],
);

export const configChangeOutcomeBaseline = pgEnum(
  'config_change_outcome_baseline',
  OUTCOME_BASELINES,
);

export interface StoredDifference {
  readonly estimate: number;
  readonly low: number;
  readonly high: number;
}

export interface StoredMeasureOutcome {
  readonly measure: string;
  readonly before: number | null;
  readonly after: number | null;
  readonly difference: StoredDifference | null;
  readonly verdict: string | null;
  readonly uncompared?: string | null;
  readonly currency: string | null;
  readonly runsBefore: number;
  readonly runsAfter: number;
  readonly likeWithLike: boolean;
}

export const configChangeOutcome = pgTable(
  'config_change_outcome',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    fingerprintBefore: text('fingerprint_before').notNull(),
    fingerprintAfter: text('fingerprint_after').notNull(),
    firstRunId: text('first_run_id').notNull(),
    tookEffectAt: timestamptz('took_effect_at').notNull(),
    pullRequest: text('pull_request'),
    commitRepository: text('commit_repository'),
    commitSha: text('commit_sha'),
    lookups: integer('lookups').notNull().default(0),
    pending: boolean('pending').notNull(),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    collected: integer('collected').notNull(),
    closedAt: timestamptz('closed_at'),
    closedAs: configChangeOutcomeClosing('closed_as'),
    baseline: configChangeOutcomeBaseline('baseline'),
    remeasureAt: timestamptz('remeasure_at'),
    measures: jsonb('measures').$type<StoredMeasureOutcome[]>(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'config_change_outcome_closing_whole',
      sql`(${table.closedAt} is null) = (${table.measures} is null) and (${table.closedAt} is null) = (${table.closedAs} is null)`,
    ),
    check(
      'config_change_outcome_remeasured_while_collecting',
      sql`${table.closedAt} is null or ${table.remeasureAt} is null`,
    ),
    check(
      'config_change_outcome_commit_whole',
      sql`(${table.commitRepository} is null) = (${table.commitSha} is null)`,
    ),
    check(
      'config_change_outcome_collected_not_negative',
      sql`${table.collected} >= 0`,
    ),
    uniqueIndex('config_change_outcome_first_run_idx').on(
      table.stationId,
      table.firstRunId,
    ),
    index('config_change_outcome_station_idx').on(
      table.stationId,
      table.tookEffectAt,
      sql`${table.firstRunId} collate "C"`,
    ),
    index('config_change_outcome_due_idx')
      .on(table.jobDueAt)
      .where(sql`${table.pending}`),
    index('config_change_outcome_remeasure_idx')
      .on(table.remeasureAt)
      .where(sql`${table.remeasureAt} is not null`),
    index('config_change_outcome_pull_request_idx').on(
      table.workspaceId,
      table.pullRequest,
    ),
    index('config_change_outcome_team_idx').on(
      table.workspaceId,
      table.teamId,
      table.tookEffectAt,
    ),
  ],
);

export const configChangeOutcomeComment = pgTable(
  'config_change_outcome_comment',
  {
    workspaceId: text('workspace_id').notNull(),
    pullRequest: text('pull_request').notNull(),
    requests: integer('requests').notNull(),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.pullRequest] }),
    check(
      'config_change_outcome_comment_requested',
      sql`${table.requests} >= 1`,
    ),
    index('config_change_outcome_comment_due_idx').on(table.jobDueAt),
  ],
);
