import { timestamptz } from '@platform/persistence/drizzle/columns';
import type { JsonObject } from '@shared-kernel/domain/json-value';
import type { BriefedMemoriesParts } from '@work/domain/value-objects/briefed-memories.vo';
import type { BriefedTaskParts } from '@work/domain/value-objects/briefed-task.vo';
import { DISPATCH_REFUSALS } from '@work/domain/value-objects/dispatch-refusal';
import { RUN_DRIVERS } from '@work/domain/value-objects/dispatch-subject';
import { VARIANT_ARMS } from '@work/domain/value-objects/dispatch-variant';
import { TRIAL_FOLLOW_UPS } from '@work/domain/value-objects/trial-follow-up';
import type { StoredStationConfigParts } from '@work/infrastructure/persistence/drizzle/mappers/station-config-parts.mapper';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
} from 'drizzle-orm/pg-core';

interface TrialRepositoryRow {
  readonly path: string;
  readonly repository: string;
}

export const dispatchKind = pgEnum('dispatch_kind', ['task', 'chat', 'trial']);

export const dispatchOutcome = pgEnum('dispatch_outcome', [
  'completed',
  'failed',
  'exhausted',
  'cancelled',
]);

export const dispatchRefusal = pgEnum('dispatch_refusal', DISPATCH_REFUSALS);

export const dispatchFollowUp = pgEnum('dispatch_follow_up', TRIAL_FOLLOW_UPS);

export const dispatchDriver = pgEnum('dispatch_driver', RUN_DRIVERS);

export const dispatchVariantArm = pgEnum('dispatch_variant_arm', VARIANT_ARMS);

export const dispatch = pgTable(
  'dispatch',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id'),
    kind: dispatchKind('kind').notNull(),
    taskId: text('task_id'),
    taskRevision: integer('task_revision'),
    stationId: text('station_id'),
    driver: dispatchDriver('driver').notNull().default('line'),
    chatId: text('chat_id'),
    basedOnRunId: text('based_on_run_id'),
    asOf: timestamptz('as_of'),
    trialRepositories:
      jsonb('trial_repositories').$type<readonly TrialRepositoryRow[]>(),
    followUp: dispatchFollowUp('follow_up'),
    order: jsonb('order').$type<JsonObject>(),
    briefedTask: jsonb('briefed_task').$type<BriefedTaskParts>(),
    briefing: text('briefing'),
    briefedMemories: jsonb('briefed_memories')
      .$type<BriefedMemoriesParts>()
      .notNull()
      .default({ briefed: [], omitted: [] }),
    stationConfig: jsonb('station_config').$type<StoredStationConfigParts>(),
    stationFingerprint: text('station_fingerprint'),
    // The station variant running when the task run was ordered, and which arm the run took.
    variantId: text('variant_id'),
    variantArm: dispatchVariantArm('variant_arm'),
    repositories: jsonb('repositories')
      .$type<readonly string[]>()
      .notNull()
      .default([]),
    toolsOnMarks: jsonb('tools_on_marks')
      .$type<readonly string[]>()
      .notNull()
      .default([]),
    orderedAt: timestamptz('ordered_at').notNull(),
    enqueued: boolean('enqueued').notNull().default(false),
    refused: dispatchRefusal('refused'),
    detachedAt: timestamptz('detached_at'),
    endedAt: timestamptz('ended_at'),
    outcome: dispatchOutcome('outcome'),
    failure: text('failure'),
    stopped: boolean('stopped').notNull().default(false),
    superseded: boolean('superseded').notNull().default(false),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('dispatch_task_idx').on(table.taskId, table.orderedAt),
    index('dispatch_station_ended_idx').on(table.stationId, table.endedAt),
    index('dispatch_station_fingerprint_idx').on(table.stationFingerprint),
    index('dispatch_chat_idx').on(table.chatId),
    index('dispatch_based_on_idx').on(table.basedOnRunId),
    index('dispatch_variant_idx')
      .on(table.variantId)
      .where(sql`${table.variantId} is not null`),
    check(
      'dispatch_variant_check',
      sql`(${table.variantId} is null) = (${table.variantArm} is null) and (${table.variantId} is null or (${table.kind} = 'task' and ${table.stationFingerprint} is not null))`,
    ),
    check(
      'dispatch_station_config_check',
      sql`(${table.stationConfig} is null) = (${table.stationFingerprint} is null)`,
    ),
    check(
      'dispatch_ending_check',
      sql`(${table.endedAt} is null) = (${table.outcome} is null)`,
    ),
    check(
      'dispatch_subject_check',
      sql`case ${table.kind}
        when 'task' then ${table.taskId} is not null and ${table.taskRevision} is not null and ${table.stationId} is not null and ${table.chatId} is null and ${table.basedOnRunId} is null
        when 'chat' then ${table.chatId} is not null and ${table.taskId} is null and ${table.stationId} is null and ${table.basedOnRunId} is null
        else ${table.basedOnRunId} is not null and ${table.taskId} is not null and ${table.stationId} is not null and ${table.chatId} is null
      end`,
    ),
  ],
);
