import {
  amount,
  isCurrencyCode,
  jsonb,
  literals,
  timestamptz,
} from '@platform/persistence/drizzle/columns';
import { RUN_ASKS } from '@runs/domain/value-objects/run-policy.vo';
import {
  RUN_STATES,
  TERMINAL_RUN_STATES,
} from '@runs/domain/value-objects/run-state';
import { RUN_TURN_STATES } from '@runs/domain/value-objects/run-turn.vo';
import { UNKNOWN_USAGE_REASONS } from '@runs/domain/value-objects/run-usage.vo';
import { WAIT_REASONS } from '@runs/domain/value-objects/run-waiting';
import { RUNNER_SOURCE_KINDS } from '@runs/domain/value-objects/runner-source.vo';
import { STORE_SOURCES } from '@runs/domain/value-objects/store-source';
import { WORKING_COPY_RESTORES } from '@runs/domain/value-objects/working-copy-key.vo';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import type { CheckoutHeadParts } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { WORKING_COPY_REQUIREMENT_KINDS } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { sql } from 'drizzle-orm';
import {
  bigint,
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

export const runState = pgEnum('run_state', RUN_STATES);

export const runTurn = pgEnum('run_turn', RUN_TURN_STATES);

export const runAsks = pgEnum('run_asks', RUN_ASKS);

export const runnerSourceKind = pgEnum(
  'runner_source_kind',
  RUNNER_SOURCE_KINDS,
);

export const runWaitReason = pgEnum('run_wait_reason', WAIT_REASONS);

export const workingCopyRequirement = pgEnum(
  'working_copy_requirement',
  WORKING_COPY_REQUIREMENT_KINDS,
);

export const runStoreSource = pgEnum('run_store_source', STORE_SOURCES);

export const runUsageUnknownReason = pgEnum(
  'run_usage_unknown_reason',
  UNKNOWN_USAGE_REASONS,
);

export const workingCopyRestores = pgEnum(
  'working_copy_restores',
  WORKING_COPY_RESTORES,
);

export interface RunTurnReportParts {
  readonly handover: {
    readonly next: string;
    readonly note: string;
    readonly suggest: string;
    readonly attachments: readonly {
      readonly id: string;
      readonly name: string;
      readonly contentType: string;
      readonly size: number;
    }[];
  } | null;
  readonly session: string | null;
  readonly heads: readonly { readonly path: string; readonly commit: string }[];
  readonly reportedBy: string;
}

export const run = pgTable(
  'run',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    harness: text('harness').notNull(),
    priority: integer('priority').default(0).notNull(),
    requesterOwner: text('requester_owner').notNull(),
    requesterKind: text('requester_kind').notNull(),
    requesterId: text('requester_id').notNull(),
    requesterToken: text('requester_token'),
    teamId: text('team_id'),
    holdsTurn: boolean('holds_turn').notNull(),
    gated: boolean('gated').notNull(),
    actsBeyondItself: boolean('acts_beyond_itself').notNull(),
    asks: runAsks('asks').notNull(),
    listed: boolean('listed').notNull(),
    exclusive: boolean('exclusive').notNull(),
    // The columns keep their first names, which the control plane still running during a deploy writes (R11-P3-14).
    waitsOutHolds: boolean('waits_out_usage_limits').notNull().default(false),
    usesSecrets: boolean('uses_secrets').notNull().default(false),
    injectsSecrets: boolean('injects_secrets').notNull().default(false),
    workingCopyKey: text('working_copy_key'),
    workingCopyRejoinable: boolean('working_copy_rejoinable'),
    workingCopyRestores: workingCopyRestores('working_copy_restores'),
    restoreArchiveId: text('restore_archive_id'),
    extensions: jsonb('extensions')
      .$type<Readonly<Record<string, JsonValue>>>()
      .notNull()
      .default({}),
    tags: jsonb('tags')
      .$type<Readonly<Record<string, string>>>()
      .notNull()
      .default({}),
    lineId: text('line_id'),
    lineFingerprint: text('line_fingerprint'),
    orderFingerprint: text('order_fingerprint'),
    state: runState('state').notNull(),
    spec: jsonb('spec').$type<unknown>().notNull(),
    attempt: integer('attempt').notNull().default(1),
    placement: jsonb('placement')
      .$type<readonly (readonly string[])[]>()
      .notNull()
      .default([]),
    placementImage: text('placement_image'),
    workingCopies: workingCopyRequirement('working_copies')
      .notNull()
      .default('spotlight'),
    workingCopyStore: text('working_copy_store'),
    storeFollows: runStoreSource('store_follows'),
    ranIn: text('ran_in'),
    // The pool or trust of the runner that claimed the run last, as it was then.
    ranOnKind: runnerSourceKind('ran_on_kind'),
    ranOnKey: text('ran_on_key'),
    ranOnPlatform: boolean('ran_on_platform'),
    claimedBy: text('claimed_by'),
    leaseExpiresAt: timestamptz('lease_expires_at'),
    stopRequestedAt: timestamptz('stop_requested_at'),
    reservedFor: text('reserved_for'),
    reservedPool: text('reserved_pool'),
    reservedUntil: timestamptz('reserved_until'),
    provisionAttempts: integer('provision_attempts').notNull().default(0),
    nextProvisionAttemptAt: timestamptz('next_provision_attempt_at'),
    requeueCount: integer('requeue_count').notNull().default(0),
    suspendedAttempts: integer('suspended_attempts')
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    unfetchedAttempts: integer('unfetched_attempts')
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    heldAttempts: integer('limited_attempts')
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    timedOutAttempts: integer('timed_out_attempts')
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    retryProbeAttempts: integer('retry_probe_attempts')
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    startedAt: timestamptz('started_at'),
    firstStartedAt: timestamptz('first_started_at'),
    queuedMs: bigint('queued_ms', { mode: 'number' }).notNull().default(0),
    runningMs: bigint('running_ms', { mode: 'number' }).notNull().default(0),
    endedAt: timestamptz('ended_at'),
    startedFromArchiveId: text('started_from_archive_id'),
    startedFromCheckouts: jsonb('started_from_checkouts').$type<
      readonly CheckoutHeadParts[]
    >(),
    startedFromAttempt: integer('started_from_attempt'),
    startedFromAt: timestamptz('started_from_at'),
    endHeads: jsonb('end_heads')
      .$type<
        // The attempt that reported it; none on a row an older server wrote.
        readonly (CheckoutHeadParts & { readonly attempt?: number })[]
      >()
      .notNull()
      .default([]),
    askedAPerson: boolean('asked_a_person').notNull().default(false),
    turn: runTurn('turn'),
    turnReport: jsonb('turn_report').$type<RunTurnReportParts>(),
    suspendedAt: timestamptz('suspended_at'),
    claimableFrom: timestamptz('claimable_from'),
    exitCode: integer('exit_code'),
    detail: text('detail'),
    failure: text('failure'),
    failureAttempts: integer('failure_attempts'),
    stopped: boolean('stopped').notNull().default(false),
    version: integer('version').notNull().default(0),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    queuedAt: timestamptz('queued_at').defaultNow().notNull(),
    traceparent: text('traceparent'),
    updatedAt: timestamptz('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      'run_provision_attempts_not_negative',
      sql`${table.provisionAttempts} >= 0`,
    ),
    check('run_requeue_count_not_negative', sql`${table.requeueCount} >= 0`),
    check(
      'run_working_copy_store_named',
      sql`(${table.workingCopies} = 'store') = (${table.workingCopyStore} is not null)`,
    ),
    index('run_queue_idx').on(
      table.harness,
      table.state,
      table.priority,
      table.createdAt,
    ),
    index('run_lease_idx').on(table.leaseExpiresAt),
    index('run_workspace_idx').on(table.workspaceId),
    index('run_requester_idx').on(
      table.requesterOwner,
      table.requesterKind,
      table.requesterId,
    ),
    index('run_queued_line_idx')
      .on(table.workspaceId, table.lineId)
      .where(sql`${table.lineId} is not null and ${table.state} = 'queued'`),
    check(
      'run_store_follows_line',
      sql`${table.storeFollows} is distinct from 'line' or ${table.lineId} is not null`,
    ),
    check(
      'run_store_follows_a_store',
      sql`${table.storeFollows} is null or ${table.workingCopies} <> 'any'`,
    ),
    index('run_queued_store_follows_idx')
      .on(table.workspaceId, table.storeFollows, table.lineId)
      .where(
        sql`${table.storeFollows} is not null and ${table.state} = 'queued'`,
      ),
    index('run_working_copy_key_idx').on(
      table.workspaceId,
      table.workingCopyKey,
    ),
    index('run_team_idx').on(table.teamId, table.createdAt),
    index('run_created_idx').on(table.createdAt, table.id),
    index('run_ended_updated_idx')
      .on(table.updatedAt)
      .where(sql`${table.endedAt} is not null`),
    index('run_turn_idx').on(table.turn, table.suspendedAt),
    check(
      'run_turn_check',
      sql`(${table.state} = 'suspended') = (${table.turn} is not null) and (${table.turn} is null) = (${table.turnReport} is null) and (${table.turn} is null) = (${table.suspendedAt} is null)`,
    ),
    check(
      'run_ended_at_matches_state',
      sql`(${table.state} in (${literals(TERMINAL_RUN_STATES)})) = (${table.endedAt} is not null)`,
    ),
    unique('run_workspace_id_id_key').on(table.workspaceId, table.id),
    check(
      'run_working_copy_check',
      sql`(${table.workingCopyKey} is null) = (${table.workingCopyRejoinable} is null) and (${table.workingCopyKey} is null) = (${table.workingCopyRestores} is null)`,
    ),
    check(
      'run_ran_on_check',
      sql`(${table.ranOnKind} is null) = (${table.ranOnKey} is null) and (${table.ranOnKind} is null) = (${table.ranOnPlatform} is null)`,
    ),
    index('run_reserved_idx').on(table.reservedFor),
    index('run_started_from_idx').on(
      table.startedFromArchiveId,
      table.startedFromAt,
    ),
  ],
);

export const runJournalEntry = pgTable(
  'run_journal_entry',
  {
    runId: text('run_id').notNull(),
    attempt: integer('attempt').notNull(),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    at: timestamptz('at').notNull(),
    receivedAt: timestamptz('received_at').defaultNow().notNull(),
    message: text('message'),
    data: text('data'),
    occurrence: text('occurrence'),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.attempt, table.seq] }),
    uniqueIndex('run_journal_entry_occurrence_idx')
      .on(table.runId, table.occurrence)
      .where(sql`${table.occurrence} is not null`),
  ],
);

export interface RunUsageServerCalls {
  readonly server: string;
  readonly calls: number;
  readonly failed: number;
  readonly latency: readonly number[];
  readonly lastCallFailed: boolean;
}

export interface RunUsageTools {
  readonly servers: readonly RunUsageServerCalls[];
  readonly skills: readonly string[];
}

export interface RunUsageMetered {
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costs: readonly {
    readonly amount: number;
    readonly currency: string;
  }[];
  readonly unpriced: number;
}

export interface RunUsageSpent {
  readonly costs: readonly {
    readonly amount: number;
    readonly currency: string;
  }[];
  readonly unpriced: number;
}

export const runUsage = pgTable(
  'run_usage',
  {
    runId: text('run_id').notNull(),
    attempt: integer('attempt').notNull(),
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
    tools: jsonb('tools').$type<RunUsageTools>(),
    metered: jsonb('metered').$type<RunUsageMetered>().default({
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      costs: [],
      unpriced: 0,
    }),
    spent: jsonb('spent').$type<RunUsageSpent>(),
    unknownBecause: runUsageUnknownReason('unknown_because'),
    recordedAt: timestamptz('recorded_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.attempt] }),
    index('run_usage_recorded_idx').on(table.recordedAt, table.runId),
    check(
      'run_usage_harness_currency_code',
      isCurrencyCode(table.harnessCurrency),
    ),
    check(
      'run_usage_measured_or_unknown',
      sql`(${table.unknownBecause} is null and ${table.steps} is not null and ${table.errors} is not null and ${table.changedLines} is not null and ${table.tools} is not null and ${table.metered} is not null) or (${table.unknownBecause} is not null and ${table.ms} is null and ${table.steps} is null and ${table.errors} is null and ${table.changedLines} is null and ${table.contextTokens} is null and ${table.contextWindow} is null and ${table.harnessCost} is null and ${table.harnessCurrency} is null and ${table.inputTokens} is null and ${table.outputTokens} is null and ${table.cacheReadTokens} is null and ${table.cacheWriteTokens} is null and ${table.tools} is null and ${table.metered} is null and ${table.spent} is null)`,
    ),
  ],
);

// The running total of each harness session at the end of a run, so that a run which continues the session counts only what it adds.
export const runSessionTotal = pgTable(
  'run_session_total',
  {
    runId: text('run_id')
      .notNull()
      .references(() => run.id, { onDelete: 'cascade' }),
    session: text('session').notNull(),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.session] }),
    check('run_session_total_currency_code', isCurrencyCode(table.currency)),
  ],
);

export const runUsageDue = pgTable(
  'run_usage_due',
  {
    runId: text('run_id')
      .primaryKey()
      .references(() => run.id, { onDelete: 'cascade' }),
    notedAt: timestamptz('noted_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
  },
  (table) => [
    index('run_usage_due_noted_idx').on(table.notedAt),
    check('run_usage_due_attempts_not_negative', sql`${table.attempts} >= 0`),
  ],
);

export const runUsageSweep = pgTable('run_usage_sweep', {
  sweep: text('sweep').primaryKey(),
  sweptAt: timestamptz('swept_at').notNull(),
});

// Why Spotlight provisions no runner for a queued run, as it last noted it. It is apart from the run, so that noting it does not raise the run's version.
export const runWait = pgTable('run_wait', {
  runId: text('run_id')
    .primaryKey()
    .references(() => run.id, { onDelete: 'cascade' }),
  reason: runWaitReason('reason').notNull(),
  // The queueing of the run that the wait belongs to.
  queuedAt: timestamptz('queued_at').notNull(),
  // When Spotlight first noted this reason in that queueing.
  since: timestamptz('since').notNull(),
  // For hosts-offline: the hosts the run waits for, and when Spotlight last heard from one of them.
  quietHosts: jsonb('quiet_hosts').$type<string[]>(),
  quietSince: timestamptz('quiet_since'),
  // For image-unavailable: the image that no online host can start.
  image: text('image'),
});
