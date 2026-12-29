import { RUN_SIZES } from '@insights/domain/services/run-size';
import {
  PULL_REQUEST_AUTHORS,
  ROUND_BUCKETS,
} from '@insights/domain/services/team-pull-requests';
import {
  ALERT_CONDITIONS,
  ALERT_MEASURES,
} from '@insights/domain/value-objects/alert-rule.vo';
import {
  CHECK_VERDICTS,
  type CheckVerdict,
} from '@insights/domain/value-objects/check-verdict';
import { LEFT_OUT_CAUSES } from '@insights/domain/value-objects/left-out-cause';
import {
  type ActionKind,
  DECIDING_ACTIONS,
} from '@insights/domain/value-objects/person-action.vo';
import { PULL_REQUEST_STATES } from '@insights/domain/value-objects/pull-request-state';
import { PULL_REQUEST_TYPES } from '@insights/domain/value-objects/pull-request-type';
import { RUN_ENDINGS } from '@insights/domain/value-objects/run-ending';
import { RUN_RESOLUTIONS } from '@insights/domain/value-objects/run-resolution';
import type { BotActivity } from '@insights/domain/value-objects/seen-pull-request.vo';
import { SEND_BACK_CAUSES } from '@insights/domain/value-objects/send-back-cause';
import { STATION_OUTCOMES } from '@insights/domain/value-objects/station-outcome';
import {
  amount,
  isCurrencyCode,
  jsonb,
  timestamptz,
} from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface StoredServerCalls {
  readonly server: string;
  readonly calls: number;
  readonly failed: number;
  readonly latency: readonly number[];
  readonly lastCallFailed: boolean;
}

export interface StoredTools {
  readonly servers: readonly StoredServerCalls[];
  readonly skillsRead: readonly string[];
}

export interface StoredMemories {
  readonly briefed: readonly string[];
  readonly cut: readonly string[];
  readonly read: readonly string[];
  readonly recalled: readonly string[];
  readonly delivered: readonly string[];
  readonly cutThenRead: readonly string[];
  readonly used: boolean;
}

export interface StoredRepositoryShape {
  readonly repository: string | null;
  readonly stackStartedAt: string;
  readonly changeTitles: readonly string[];
  readonly changeIntents: readonly string[];
  readonly at: string;
}

export interface StoredRepositoryCheck {
  readonly repository: string | null;
  readonly stackStartedAt: string;
  readonly verdict: CheckVerdict;
  readonly checkedAt: string;
}

export interface StoredDismissal {
  readonly tool: string;
  readonly server: string | null;
  readonly at: string;
}

export interface StoredAsk {
  readonly stationId: string;
  readonly at: string;
}

// What became of the question that the task asked at that time and that agents had to do with.
export interface StoredQuestionHandling {
  readonly askedAt: string;
  readonly agentFirst: boolean;
  readonly leftAt: string | null;
  // Missing in rows from before it was kept. Null when nobody knows.
  readonly leftBecause?: string | null;
  readonly takenAt: string | null;
  readonly answeredAt: string | null;
  readonly correctedAt: string | null;
  readonly runId: string | null;
  // What is below follows from the others. Null while people do not have it, and when they never got it.
  readonly reachedPeopleAt: string | null;
  // A person took it while the agent had it, so nobody waited for that person.
  readonly takenByAPerson: boolean;
  // Null unless its agent had it first and left it to people, for whatever reason.
  readonly passedOnAt: string | null;
  // Null unless an agent answered it and people never got it.
  readonly answeredBeforePeopleAt: string | null;
}

export interface StoredTaskAction {
  readonly kind: ActionKind;
  readonly by: string;
  readonly stationId: string;
  readonly at: string;
}

export interface StoredOccurrence {
  readonly stationId: string;
  readonly runId: string | null;
  readonly source: string;
  readonly code: string;
  readonly occurrences: number;
  readonly at: string;
}

export const runRecordEnding = pgEnum('run_record_ending', RUN_ENDINGS);
export const runRecordChecks = pgEnum('run_record_checks', CHECK_VERDICTS);
export const runResolution = pgEnum('run_resolution', RUN_RESOLUTIONS);
export const runStationOutcome = pgEnum(
  'run_station_outcome',
  STATION_OUTCOMES,
);
export const runSendBackCause = pgEnum('run_send_back_cause', SEND_BACK_CAUSES);
export const runLeftOut = pgEnum('run_left_out', LEFT_OUT_CAUSES);
export const decidingActionKind = pgEnum('deciding_action', DECIDING_ACTIONS);
export const pullRequestState = pgEnum(
  'pull_request_state',
  PULL_REQUEST_STATES,
);
export const pullRequestType = pgEnum('pull_request_type', PULL_REQUEST_TYPES);
export const pullRequestAuthor = pgEnum(
  'pull_request_author',
  PULL_REQUEST_AUTHORS,
);
export const reviewRoundBucket = pgEnum('review_round_bucket', ROUND_BUCKETS);
export const runSize = pgEnum('run_size', RUN_SIZES);
export const alertMeasure = pgEnum('alert_measure', ALERT_MEASURES);
export const alertCondition = pgEnum('alert_condition', ALERT_CONDITIONS);

export const runRecord = pgTable(
  'run_record',
  {
    runId: text('run_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id'),
    lineId: text('line_id'),
    stationId: text('station_id'),
    taskId: text('task_id'),
    fingerprint: text('fingerprint'),
    agentFingerprint: text('agent_fingerprint'),
    harness: text('harness'),
    model: text('model'),
    effort: text('effort'),
    profileKey: text('profile_key'),
    repositories: jsonb('repositories').$type<string[]>(),
    skills: jsonb('skills').$type<string[]>(),
    queuedAt: timestamptz('queued_at'),
    startedAt: timestamptz('started_at'),
    endedAt: timestamptz('ended_at'),
    queuedMs: bigint('queued_ms', { mode: 'number' }),
    runningMs: bigint('running_ms', { mode: 'number' }),
    ending: runRecordEnding('ending'),
    failure: text('failure'),
    runNumber: integer('run_number'),
    asked: boolean('asked').notNull().default(false),
    supersededAt: timestamptz('superseded_at'),
    repositoryChecks: jsonb('repository_checks')
      .$type<StoredRepositoryCheck[]>()
      .notNull()
      .default([]),
    decidingAction: decidingActionKind('deciding_action'),
    decidingActionAt: timestamptz('deciding_action_at'),
    decidingActionBy: text('deciding_action_by'),
    answeredAt: timestamptz('answered_at'),
    answeredBy: text('answered_by'),
    approvalAnsweredAt: timestamptz('approval_answered_at'),
    passedTo: text('passed_to'),
    passedAt: timestamptz('passed_at'),
    usageRecorded: boolean('usage_recorded').notNull().default(false),
    ms: integer('ms'),
    steps: integer('steps'),
    errors: integer('errors'),
    changedLines: integer('changed_lines'),
    contextTokens: integer('context_tokens'),
    contextWindow: integer('context_window'),
    contextOverflowed: boolean('context_overflowed').notNull().default(false),
    harnessCost: amount('harness_cost'),
    harnessCurrency: text('harness_currency'),
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' }),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }),
    meteredCalls: integer('metered_calls').notNull().default(0),
    meteredInputTokens: bigint('metered_input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    meteredOutputTokens: bigint('metered_output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    meteredCost: amount('metered_cost'),
    meteredCurrency: text('metered_currency'),
    tools: jsonb('tools').$type<StoredTools>(),
    dismissals: jsonb('dismissals')
      .$type<StoredDismissal[]>()
      .notNull()
      .default([]),
    memories: jsonb('memories').$type<StoredMemories>().notNull().default({
      briefed: [],
      cut: [],
      read: [],
      recalled: [],
      delivered: [],
      cutThenRead: [],
      used: false,
    }),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'run_record_harness_currency_code',
      isCurrencyCode(table.harnessCurrency),
    ),
    check(
      'run_record_metered_currency_code',
      isCurrencyCode(table.meteredCurrency),
    ),
    check(
      'run_record_metered_cost_paired',
      sql`(${table.meteredCost} is null) = (${table.meteredCurrency} is null)`,
    ),
    index('run_record_team_idx').on(table.teamId, table.endedAt),
    index('run_record_task_idx').on(table.taskId, table.endedAt),
    index('run_record_workspace_idx').on(table.workspaceId),
    index('run_record_ended_idx').on(table.endedAt),
  ],
);

export const runFact = pgTable(
  'run_fact',
  {
    runId: text('run_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    taskId: text('task_id').notNull(),
    fingerprint: text('fingerprint'),
    agentFingerprint: text('agent_fingerprint'),
    harness: text('harness').notNull(),
    model: text('model'),
    effort: text('effort'),
    profileKey: text('profile_key'),
    repositories: jsonb('repositories').$type<string[]>().notNull(),
    skills: jsonb('skills').$type<string[]>().notNull(),
    queuedAt: timestamptz('queued_at'),
    startedAt: timestamptz('started_at'),
    endedAt: timestamptz('ended_at').notNull(),
    queuedMs: bigint('queued_ms', { mode: 'number' }),
    runningMs: bigint('running_ms', { mode: 'number' }),
    beganAt: timestamptz('began_at').notNull(),
    endedAs: runRecordEnding('ended_as').notNull(),
    ending: runRecordEnding('ending').notNull(),
    resolution: runResolution('resolution').notNull(),
    // Null until the fact is projected again after the column came.
    // Why the send-back that brought its work back was no failure of the run, as maintenance read it.
    sendBackCause: runSendBackCause('send_back_cause'),
    stationOutcome: runStationOutcome('station_outcome'),
    // When a correction first faulted the run's own work, as maintenance read it; null when none does.
    correctedAt: timestamptz('corrected_at'),
    ran: boolean('ran').notNull(),
    leftOut: runLeftOut('left_out'),
    ranAConfig: boolean('ran_a_config').notNull(),
    size: runSize('size'),
    failure: text('failure'),
    runNumber: integer('run_number').notNull(),
    asked: boolean('asked').notNull(),
    supersededAt: timestamptz('superseded_at'),
    followedAt: timestamptz('followed_at'),
    checks: runRecordChecks('checks'),
    checkedAt: timestamptz('checked_at'),
    decidingAction: decidingActionKind('deciding_action'),
    decidingActionAt: timestamptz('deciding_action_at'),
    decidingActionBy: text('deciding_action_by'),
    answeredAt: timestamptz('answered_at'),
    answeredBy: text('answered_by'),
    approvalAnsweredAt: timestamptz('approval_answered_at'),
    passedTo: text('passed_to'),
    passedAt: timestamptz('passed_at'),
    usageRecorded: boolean('usage_recorded').notNull(),
    ms: integer('ms'),
    steps: integer('steps'),
    errors: integer('errors'),
    changedLines: integer('changed_lines'),
    contextTokens: integer('context_tokens'),
    contextWindow: integer('context_window'),
    contextOverflowed: boolean('context_overflowed').notNull().default(false),
    harnessCost: amount('harness_cost'),
    harnessCurrency: text('harness_currency'),
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
    cacheReadTokens: bigint('cache_read_tokens', { mode: 'number' }),
    cacheWriteTokens: bigint('cache_write_tokens', { mode: 'number' }),
    meteredCalls: integer('metered_calls').notNull().default(0),
    meteredInputTokens: bigint('metered_input_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    meteredOutputTokens: bigint('metered_output_tokens', { mode: 'number' })
      .notNull()
      .default(0),
    meteredCost: amount('metered_cost'),
    meteredCurrency: text('metered_currency'),
    tools: jsonb('tools').$type<StoredTools>(),
    dismissals: jsonb('dismissals').$type<StoredDismissal[]>().notNull(),
    memories: jsonb('memories').$type<StoredMemories>().notNull(),
    openedById: text('opened_by_id'),
    taskOpenedAt: timestamptz('task_opened_at'),
    pullRequest: text('pull_request'),
    pullRequestState: pullRequestState('pull_request_state'),
    pullRequestOpenedAt: timestamptz('pull_request_opened_at'),
    pullRequestClosedAt: timestamptz('pull_request_closed_at'),
  },
  (table) => [
    check(
      'run_fact_harness_currency_code',
      isCurrencyCode(table.harnessCurrency),
    ),
    check(
      'run_fact_metered_currency_code',
      isCurrencyCode(table.meteredCurrency),
    ),
    check(
      'run_fact_metered_cost_paired',
      sql`(${table.meteredCost} is null) = (${table.meteredCurrency} is null)`,
    ),
    index('run_fact_station_outcome_unset_idx')
      .on(table.runId)
      .where(sql`${table.stationOutcome} is null`),
    index('run_fact_team_ended_idx').on(
      table.workspaceId,
      table.teamId,
      table.endedAt,
    ),
    index('run_fact_ended_idx').on(table.endedAt),
    index('run_fact_station_began_idx').on(
      table.workspaceId,
      table.teamId,
      table.stationId,
      table.beganAt,
      sql`${table.runId} collate "C"`,
    ),
    index('run_fact_station_ended_idx').on(
      table.workspaceId,
      table.teamId,
      table.stationId,
      table.endedAt,
    ),
    index('run_fact_config_idx')
      .on(
        table.teamId,
        table.stationId,
        table.beganAt,
        sql`${table.runId} collate "C"`,
      )
      .where(sql`${table.ranAConfig}`),
    index('run_fact_task_idx').on(table.taskId),
    index('run_fact_station_sent_back_idx')
      .on(
        table.workspaceId,
        table.teamId,
        table.lineId,
        table.stationId,
        table.decidingActionAt,
        sql`${table.runId} collate "C"`,
      )
      .where(sql`${table.decidingAction} = 'sent-back'`),
    index('run_fact_station_passed_idx')
      .on(
        table.workspaceId,
        table.teamId,
        table.lineId,
        table.stationId,
        table.passedAt,
        sql`${table.runId} collate "C"`,
      )
      .where(sql`${table.passedTo} is not null`),
  ],
);

export const taskAction = pgTable(
  'task_action',
  {
    taskId: text('task_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id'),
    lineId: text('line_id'),
    stationId: text('station_id'),
    openedById: text('opened_by_id'),
    openedAt: timestamptz('opened_at'),
    asks: jsonb('asks').$type<StoredAsk[]>().notNull().default([]),
    actions: jsonb('actions').$type<StoredTaskAction[]>().notNull().default([]),
    questionHandlings: jsonb('question_handlings')
      .$type<StoredQuestionHandling[]>()
      .notNull()
      .default([]),
    lastActionAt: timestamptz('last_action_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('task_action_team_idx').on(table.teamId, table.lastActionAt),
    index('task_action_workspace_idx').on(table.workspaceId),
  ],
);

export const taskFailures = pgTable(
  'task_failures',
  {
    taskId: text('task_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    occurrences: jsonb('occurrences')
      .$type<StoredOccurrence[]>()
      .notNull()
      .default([]),
    lastAt: timestamptz('last_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('task_failures_last_idx').on(table.workspaceId, table.lastAt),
    index('task_failures_team_idx').on(table.teamId, table.lastAt),
  ],
);

export const deletedTask = pgTable(
  'deleted_task',
  {
    taskId: text('task_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
  },
  (table) => [index('deleted_task_workspace_idx').on(table.workspaceId)],
);

export const deletedWorkspace = pgTable('deleted_workspace', {
  workspaceId: text('workspace_id').primaryKey(),
});

export const deletedTeam = pgTable(
  'deleted_team',
  {
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.teamId] })],
);

export const pullRequestRecord = pgTable(
  'pull_request_record',
  {
    workspaceId: text('workspace_id').notNull(),
    pullRequest: text('pull_request').notNull(),
    repository: text('repository'),
    number: integer('number'),
    title: text('title'),
    author: text('author'),
    authorIsBot: boolean('author_is_bot').notNull().default(false),
    branch: text('branch'),
    additions: integer('additions'),
    deletions: integer('deletions'),
    changedFiles: integer('changed_files'),
    openedAt: timestamptz('opened_at'),
    state: pullRequestState('state'),
    closedAt: timestamptz('closed_at'),
    updatedAt: timestamptz('updated_at'),
    readyForReviewAt: timestamptz('ready_for_review_at'),
    draftPeriods: jsonb('draft_periods')
      .$type<{ from: string; to: string | null }[]>()
      .notNull()
      .default([]),
    firstReviewAt: timestamptz('first_review_at'),
    firstUnblockingReviewAt: timestamptz('first_unblocking_review_at'),
    firstApprovedAt: timestamptz('first_approved_at'),
    humanReviewedAt: timestamptz('human_reviewed_at')
      .array()
      .notNull()
      .default([]),
    reviews: integer('reviews').notNull().default(0),
    reviewRounds: integer('review_rounds').notNull().default(0),
    reviewComments: integer('review_comments').notNull().default(0),
    botActivity: jsonb('bot_activity')
      .$type<BotActivity[]>()
      .notNull()
      .default([]),
    isRevert: boolean('is_revert').notNull().default(false),
    revertedBy: text('reverted_by'),
    seenVersion: integer('seen_version'),
    ownerTaskId: text('owner_task_id'),
    ownerTeamId: text('owner_team_id'),
    ownerOpenedAt: timestamptz('owner_opened_at'),
    reviewTaskIds: text('review_task_ids').array().notNull().default([]),
    reviewTeamIds: text('review_team_ids').array().notNull().default([]),
    githubPurgedAt: timestamptz('github_purged_at'),
    // When Spotlight said it conflicts because its base moved after its head was pushed, as ISO times.
    baseMovedConflicts: jsonb('base_moved_conflicts')
      .$type<string[]>()
      .notNull()
      .default([]),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.pullRequest] }),
    index('pull_request_record_opened_idx').on(
      table.workspaceId,
      table.openedAt,
    ),
    index('pull_request_record_repository_idx').on(
      table.workspaceId,
      table.repository,
    ),
    index('pull_request_record_owner_idx').on(table.ownerTaskId),
    index('pull_request_record_team_idx').on(table.ownerTeamId),
    index('pull_request_record_purged_idx').on(table.githubPurgedAt),
    index('pull_request_record_review_tasks_idx').using(
      'gin',
      table.reviewTaskIds,
    ),
    index('pull_request_record_review_teams_idx').using(
      'gin',
      table.reviewTeamIds,
    ),
  ],
);

export const pullRequestFact = pgTable(
  'pull_request_fact',
  {
    workspaceId: text('workspace_id').notNull(),
    pullRequest: text('pull_request').notNull(),
    type: pullRequestType('type').notNull(),
    madeBy: pullRequestAuthor('made_by').notNull(),
    rounds: reviewRoundBucket('rounds').notNull(),
    mergedAt: timestamptz('merged_at'),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.pullRequest] })],
);

export const taskChangeShape = pgTable(
  'task_change_shape',
  {
    taskId: text('task_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    shapes: jsonb('shapes')
      .$type<StoredRepositoryShape[]>()
      .notNull()
      .default([]),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('task_change_shape_team_idx').on(table.workspaceId, table.teamId),
  ],
);

export const chatRecord = pgTable(
  'chat_record',
  {
    chatId: text('chat_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    startedById: text('started_by_id').notNull(),
    startedAt: timestamptz('started_at').notNull(),
  },
  (table) => [
    index('chat_record_team_idx').on(table.teamId, table.startedAt),
    index('chat_record_workspace_idx').on(table.workspaceId),
  ],
);

export const chatRunSpend = pgTable(
  'chat_run_spend',
  {
    runId: text('run_id').primaryKey(),
    chatId: text('chat_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    harness: text('harness').notNull(),
    model: text('model'),
    repositories: jsonb('repositories').$type<string[]>().notNull(),
    harnessCost: amount('harness_cost'),
    harnessCurrency: text('harness_currency'),
    meteredCalls: integer('metered_calls').notNull().default(0),
    meteredCost: amount('metered_cost'),
    meteredCurrency: text('metered_currency'),
    spentAt: timestamptz('spent_at').notNull(),
  },
  (table) => [
    check(
      'chat_run_spend_harness_currency_code',
      isCurrencyCode(table.harnessCurrency),
    ),
    check(
      'chat_run_spend_metered_currency_code',
      isCurrencyCode(table.meteredCurrency),
    ),
    check(
      'chat_run_spend_metered_cost_paired',
      sql`(${table.meteredCost} is null) = (${table.meteredCurrency} is null)`,
    ),
    index('chat_run_spend_team_idx').on(
      table.workspaceId,
      table.teamId,
      table.spentAt,
    ),
  ],
);

/** What the team's other runs cost: assist sessions, replays, searches and the like, which run at no station. */
export const teamRunSpend = pgTable(
  'team_run_spend',
  {
    runId: text('run_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    source: text('source').notNull(),
    attempt: integer('attempt').notNull(),
    harnessCost: amount('harness_cost'),
    harnessCurrency: text('harness_currency'),
    meteredCalls: integer('metered_calls').notNull().default(0),
    meteredCost: amount('metered_cost'),
    meteredCurrency: text('metered_currency'),
    spentAt: timestamptz('spent_at').notNull(),
  },
  (table) => [
    check(
      'team_run_spend_harness_currency_code',
      isCurrencyCode(table.harnessCurrency),
    ),
    check(
      'team_run_spend_metered_currency_code',
      isCurrencyCode(table.meteredCurrency),
    ),
    check(
      'team_run_spend_metered_cost_paired',
      sql`(${table.meteredCost} is null) = (${table.meteredCurrency} is null)`,
    ),
    index('team_run_spend_team_idx').on(
      table.workspaceId,
      table.teamId,
      table.spentAt,
    ),
  ],
);

export const stationAlertState = pgTable(
  'station_alert_state',
  {
    stationId: text('station_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('station_alert_state_team_idx').on(table.workspaceId, table.teamId),
  ],
);

export const stationAlert = pgTable(
  'station_alert',
  {
    id: text('id').primaryKey(),
    stationId: text('station_id')
      .notNull()
      .references(() => stationAlertState.stationId, { onDelete: 'cascade' }),
    measure: alertMeasure('measure').notNull(),
    condition: alertCondition('condition').notNull(),
    threshold: doublePrecision('threshold').notNull(),
    over: integer('over').notNull(),
    value: doublePrecision('value').notNull(),
    baseline: doublePrecision('baseline'),
    runId: text('run_id').notNull(),
    taskId: text('task_id').notNull(),
    firedAt: timestamptz('fired_at').notNull(),
    resolvedAt: timestamptz('resolved_at'),
    clearRuns: integer('clear_runs').notNull().default(0),
    // Written for instances that do not read seen_run_ids yet.
    lastSeenRunId: text('last_seen_run_id'),
    seenRunIds: text('seen_run_ids').array().notNull().default([]),
  },
  (table) => [
    check(
      'station_alert_clear_runs_not_negative',
      sql`${table.clearRuns} >= 0`,
    ),
    index('station_alert_station_idx').on(table.stationId, table.firedAt),
    index('station_alert_task_idx').on(table.taskId),
    uniqueIndex('station_alert_open_rule_idx')
      .on(table.stationId, table.measure, table.condition)
      .where(sql`${table.resolvedAt} is null`),
  ],
);
