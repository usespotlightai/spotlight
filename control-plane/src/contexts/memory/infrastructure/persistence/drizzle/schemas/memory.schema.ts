import { MEMORY_PROPOSAL_STATES } from '@memory/domain/lifecycles/memory-proposal.lifecycle';
import { MEMORY_PULL_REQUEST_STATES } from '@memory/domain/lifecycles/memory-pull-request.lifecycle';
import { MEMORY_RETIREMENT_STATES } from '@memory/domain/lifecycles/memory-retirement.lifecycle';
import { MEMORY_USES } from '@memory/domain/value-objects/memory-use';
import { jsonb, timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const memoryUseVia = pgEnum('memory_use_via', MEMORY_USES);
export const memoryProposalState = pgEnum(
  'memory_proposal_state',
  MEMORY_PROPOSAL_STATES,
);
export const memoryPullRequestState = pgEnum(
  'memory_pull_request_state',
  MEMORY_PULL_REQUEST_STATES,
);
export const memoryRetirementState = pgEnum(
  'memory_retirement_state',
  MEMORY_RETIREMENT_STATES,
);

export const memorySet = pgTable(
  'memory_set',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineKey: text('line_key'),
    stationKey: text('station_key'),
    lineId: text('line_id'),
    stationId: text('station_id'),
    sourceRepository: text('source_repository'),
    sourcePath: text('source_path'),
    writable: boolean('writable').notNull(),
    appliedAt: timestamptz('applied_at').notNull(),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    unique('memory_set_place_idx')
      .on(table.teamId, table.lineKey, table.stationKey)
      .nullsNotDistinct(),
    index('memory_set_source_idx').on(
      table.workspaceId,
      sql`lower(${table.sourceRepository})`,
      table.sourcePath,
    ),
    check(
      'memory_set_station_on_line',
      sql`(${table.stationKey} is null or ${table.lineKey} is not null) and (${table.lineKey} is null) = (${table.lineId} is null) and (${table.stationKey} is null) = (${table.stationId} is null)`,
    ),
    check(
      'memory_set_source_whole',
      sql`(${table.sourceRepository} is null) = (${table.sourcePath} is null) and (not ${table.writable} or ${table.sourceRepository} is not null)`,
    ),
  ],
);

export const memoryRevision = pgTable(
  'memory_revision',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    setId: text('set_id').notNull(),
    lineKey: text('line_key'),
    stationKey: text('station_key'),
    lineId: text('line_id'),
    stationId: text('station_id'),
    name: text('name').notNull(),
    digest: text('digest').notNull(),
    content: text('content').notNull(),
    body: text('body').notNull(),
    repository: text('repository'),
    paths: jsonb('paths').$type<string[]>().notNull(),
    stoodFrom: timestamptz('stood_from').notNull(),
    stoodUntil: timestamptz('stood_until'),
  },
  (table) => [
    uniqueIndex('memory_revision_standing_idx')
      .on(table.setId, table.name)
      .where(sql`${table.stoodUntil} is null`),
    index('memory_revision_team_idx').on(
      table.teamId,
      table.stoodFrom,
      table.stoodUntil,
    ),
    index('memory_revision_set_idx').on(table.setId, table.name),
    check(
      'memory_revision_stood_in_order',
      sql`${table.stoodUntil} is null or ${table.stoodUntil} >= ${table.stoodFrom}`,
    ),
    index('memory_revision_body_search_idx').using(
      'gin',
      sql`to_tsvector('english', ${table.body})`,
    ),
  ],
);

export const memoryUse = pgTable(
  'memory_use',
  {
    revisionId: text('revision_id')
      .notNull()
      .references(() => memoryRevision.id, { onDelete: 'cascade' }),
    runId: text('run_id').notNull(),
    via: memoryUseVia('via').notNull(),
    at: timestamptz('at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.revisionId, table.runId, table.via] }),
    index('memory_use_run_idx').on(table.runId, table.at),
  ],
);

/** A repository the last drafting could not write to; `at` is an ISO time. */
export interface StoredDraftFailure {
  readonly repository: string;
  readonly reason: string;
  readonly at: string;
}

export const memoryProposalSet = pgTable(
  'memory_proposal_set',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    discarded: boolean('discarded').notNull().default(false),
    drafting: boolean('drafting').notNull().default(false),
    stalled: boolean('stalled').notNull().default(false),
    draftFailures: jsonb('draft_failures')
      .$type<StoredDraftFailure[]>()
      .notNull()
      .default([]),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('memory_proposal_set_task_idx').on(table.taskId),
    index('memory_proposal_set_stalled_idx')
      .on(table.id)
      .where(sql`${table.stalled}`),
    index('memory_proposal_set_drafting_idx')
      .on(table.jobDueAt)
      .where(sql`${table.drafting}`),
    check(
      'memory_proposal_set_attempts_not_negative',
      sql`${table.jobAttempts} >= 0`,
    ),
  ],
);

export const memoryPullRequest = pgTable(
  'memory_pull_request',
  {
    setId: text('set_id')
      .notNull()
      .references(() => memoryProposalSet.id, { onDelete: 'cascade' }),
    repository: text('repository').notNull(),
    branch: text('branch').notNull(),
    number: integer('number').notNull(),
    url: text('url').notNull(),
    state: memoryPullRequestState('state').notNull(),
    held: boolean('held').notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.setId, table.url] }),
    uniqueIndex('memory_pull_request_branch_idx').on(
      table.setId,
      table.repository,
      table.branch,
    ),
    uniqueIndex('memory_pull_request_current_idx')
      .on(table.setId, table.repository)
      .where(sql`${table.state} in ('open', 'closing')`),
    index('memory_pull_request_url_idx').on(table.url),
  ],
);

export const memoryProposal = pgTable(
  'memory_proposal',
  {
    id: text('id').primaryKey(),
    setId: text('set_id')
      .notNull()
      .references(() => memoryProposalSet.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    body: text('body').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id'),
    stationId: text('station_id'),
    repository: text('repository'),
    paths: jsonb('paths').$type<string[]>().notNull(),
    taskId: text('task_id').notNull(),
    runId: text('run_id').notNull(),
    steps: jsonb('steps').$type<number[]>().notNull(),
    notes: jsonb('notes').$type<number[]>().notNull(),
    fromAnswer: boolean('from_answer').notNull().default(false),
    forgets: text('forgets'),
    forgetReason: text('forget_reason'),
    recordedAt: timestamptz('recorded_at').notNull(),
    state: memoryProposalState('state').notNull().default('proposed'),
    pullRequestRepository: text('pull_request_repository'),
    pullRequestUrl: text('pull_request_url'),
    writtenSetId: text('written_set_id'),
    writtenName: text('written_name'),
    writtenFolder: text('written_folder'),
    applied: boolean('applied').notNull().default(false),
    settledAt: timestamptz('settled_at'),
    closedById: text('closed_by_id'),
    acceptedById: text('accepted_by_id'),
    acceptedAt: timestamptz('accepted_at'),
    unwritable: boolean('unwritable').notNull().default(false),
  },
  (table) => [
    check('memory_proposal_position_not_negative', sql`${table.position} >= 0`),
    check(
      'memory_proposal_from_one_answer',
      sql`not ${table.fromAnswer} or (jsonb_array_length(${table.steps}) = 0 and jsonb_array_length(${table.notes}) = 1)`,
    ),
    check(
      'memory_proposal_forgets_with_reason',
      sql`(${table.forgets} is null) = (${table.forgetReason} is null)`,
    ),
    check(
      'memory_proposal_written_whole',
      sql`(${table.writtenSetId} is null) = (${table.writtenName} is null) and (${table.writtenSetId} is null) = (${table.pullRequestUrl} is null) and (${table.pullRequestUrl} is null) = (${table.pullRequestRepository} is null)`,
    ),
    check(
      'memory_proposal_applied_only_merged',
      sql`not ${table.applied} or ${table.state} = 'merged'`,
    ),
    check(
      'memory_proposal_opened_has_pull_request',
      sql`${table.state} <> 'opened' or ${table.pullRequestUrl} is not null`,
    ),
    check(
      'memory_proposal_unwritable_only_accepted',
      sql`not ${table.unwritable} or ${table.state} = 'accepted'`,
    ),
    check(
      'memory_proposal_accepted_has_no_pull_request',
      sql`${table.state} <> 'accepted' or ${table.pullRequestUrl} is null`,
    ),
    check(
      'memory_proposal_settled_matches_state',
      sql`(${table.state} in ('merged', 'closed')) = (${table.settledAt} is not null) and (${table.closedById} is null or ${table.state} = 'closed')`,
    ),
    check(
      'memory_proposal_accepted_whole',
      sql`(${table.acceptedById} is null) = (${table.acceptedAt} is null)`,
    ),
    check(
      'memory_proposal_accepted_matches_state',
      sql`(${table.state} <> 'proposed' or ${table.acceptedById} is null) and (${table.state} not in ('accepted', 'opened', 'merged') or ${table.acceptedById} is not null)`,
    ),
    uniqueIndex('memory_proposal_position_idx').on(table.setId, table.position),
    index('memory_proposal_settled_idx').on(
      table.teamId,
      table.state,
      table.settledAt,
    ),
    index('memory_proposal_pull_request_idx').on(table.pullRequestUrl),
    index('memory_proposal_written_set_idx')
      .on(table.writtenSetId)
      .where(
        sql`${table.state} in ('opened', 'merged') and not ${table.applied}`,
      ),
    index('memory_proposal_written_folder_idx')
      .on(sql`lower(${table.pullRequestRepository})`, table.writtenFolder)
      .where(
        sql`${table.state} in ('opened', 'merged') and not ${table.applied}`,
      ),
    index('memory_proposal_unwritable_idx')
      .on(table.teamId)
      .where(sql`${table.unwritable}`),
  ],
);

export const memoryRetirement = pgTable(
  'memory_retirement',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    setId: text('set_id').notNull(),
    name: text('name').notNull(),
    key: text('key').notNull(),
    revisionId: text('revision_id').notNull(),
    reason: text('reason').notNull(),
    proposedAt: timestamptz('proposed_at').notNull(),
    state: memoryRetirementState('state').notNull().default('proposed'),
    repository: text('repository').notNull(),
    path: text('path').notNull(),
    pullRequestNumber: integer('pull_request_number'),
    pullRequestUrl: text('pull_request_url'),
    settledAt: timestamptz('settled_at'),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('memory_retirement_revision_idx').on(
      table.teamId,
      table.revisionId,
      table.proposedAt,
    ),
    uniqueIndex('memory_retirement_waiting_idx')
      .on(table.revisionId)
      .where(sql`${table.state} in ('proposed', 'opened')`),
    index('memory_retirement_due_idx')
      .on(table.jobDueAt)
      .where(sql`${table.state} = 'proposed'`),
    index('memory_retirement_pull_request_idx').on(table.pullRequestUrl),
    check(
      'memory_retirement_opened_has_pull_request',
      sql`${table.state} <> 'opened' or ${table.pullRequestUrl} is not null`,
    ),
    check(
      'memory_retirement_pull_request_whole',
      sql`(${table.pullRequestNumber} is null) = (${table.pullRequestUrl} is null)`,
    ),
    check(
      'memory_retirement_settled_matches_state',
      sql`(${table.state} in ('merged', 'closed')) = (${table.settledAt} is not null)`,
    ),
    check(
      'memory_retirement_attempts_not_negative',
      sql`${table.jobAttempts} >= 0`,
    ),
  ],
);
