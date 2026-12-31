import { jsonb, timestamptz } from '@platform/persistence/drizzle/columns';
import { CHAT_MESSAGE_KINDS } from '@work/domain/entities/chat-message.entity';
import type { ProposalState } from '@work/domain/lifecycles/task-proposal.lifecycle';
import {
  RENEWAL_REASONS,
  type RenewalReason,
} from '@work/domain/value-objects/chat-renewal.vo';
import { CHAT_RUN_PURPOSES } from '@work/domain/value-objects/chat-run-purpose';
import { CHAT_SCOPES } from '@work/domain/value-objects/chat-scope.vo';
import type {
  WakeUpCause,
  WakeUpTrust,
} from '@work/domain/value-objects/chat-wake-up.vo';
import type { LookSkippedReason } from '@work/domain/value-objects/skipped-look.vo';
import type { TaskEndingState } from '@work/domain/value-objects/task-ending.vo';
import type { ApprovalRow } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface ProposalRow {
  readonly lineId: string;
  readonly stationId: string;
  readonly title: string;
  readonly description: string | null;
  readonly base: string | null;
  readonly state: ProposalState;
  readonly taskId: string | null;
  readonly decidedAt: string | null;
  readonly blockedBy?: readonly number[];
  readonly blockedByTasks?: readonly string[];
  readonly replacedBy?: number | null;
  readonly dismissedBecause?: string | null;
  // Absent on one that was stored before this was noted.
  readonly fromOutside?: boolean | null;
}

export interface TraceRow {
  readonly taskId: string;
  readonly title: string;
  readonly teamId: string;
}

export interface TargetStationRow {
  readonly lineId: string;
  readonly lineKey: string;
  readonly lineName: string;
  readonly stationId: string;
  readonly stationKey: string;
  readonly stationName: string;
}

export interface ChatPullRequestRow {
  readonly taskId: string;
  readonly url: string;
}

export interface TaskEndingRow {
  readonly taskId: string;
  readonly title: string;
  readonly state: TaskEndingState;
  readonly pullRequests: readonly string[];
  readonly reason: string | null;
  readonly station: string | null;
  readonly by: string | null;
  // Absent for each other task, and on rows from before it was kept.
  readonly fromOutside?: true;
}

export interface WakeUpRow {
  readonly reference: string;
  readonly trust: WakeUpTrust;
  readonly causes: readonly WakeUpCause[];
  readonly quiet: string | null;
  // Absent on rows from before it was kept.
  readonly tookTooLong?: boolean;
  // Absent for each other wake-up. A server that doesn't know it still limits the run, by its trust.
  readonly onlyAnswers?: true;
  // Absent for each other wake-up, and on rows from before it was kept.
  readonly taskFromOutside?: true;
}

export interface RenewalRow {
  readonly reason: RenewalReason;
  readonly summary: string;
  readonly harness: string;
  readonly kept: readonly number[];
  readonly notebookRevision: number | null;
}

export interface SkippedLookRow {
  readonly reference: string;
  readonly because: LookSkippedReason;
  readonly tasks: readonly { readonly id: string; readonly title: string }[];
}

export const chatRunPurpose = pgEnum('chat_run_purpose', CHAT_RUN_PURPOSES);

export const chatRenewalReason = pgEnum('chat_renewal_reason', RENEWAL_REASONS);

export const chatMessageKind = pgEnum('chat_message_kind', CHAT_MESSAGE_KINDS);

export const chatScope = pgEnum('chat_scope', CHAT_SCOPES);

export const chat = pgTable(
  'chat',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    startedById: text('started_by_id'),
    scope: chatScope('scope').notNull().default('private'),
    agentId: text('agent_id'),
    // The message of the main chat that a person started the thread from.
    startedFrom: integer('started_from'),
    // The question of a task that the thread is for: the task and the position of the note.
    question: text('question'),
    // Whether a person started the thread in the team, from no message.
    startedInTeam: boolean('started_in_team').notNull().default(false),
    title: text('title').notNull(),
    // Whether its first message still names it.
    awaitsTitle: boolean('awaits_title').notNull().default(false),
    harness: text('harness'),
    model: text('model'),
    effort: text('effort'),
    repositories: jsonb('repositories').$type<string[]>().notNull().default([]),
    targetStation: jsonb('target_station').$type<TargetStationRow>(),
    currentRunId: text('current_run_id'),
    currentRunPurpose: chatRunPurpose('current_run_purpose'),
    renewingFor: chatRenewalReason('renewing_for'),
    sessionId: text('session_id'),
    sessionTokens: integer('session_tokens'),
    sessionWindow: integer('session_window'),
    lastRunEndedAt: timestamptz('last_run_ended_at'),
    missedWakeUp: boolean('missed_wake_up').notNull().default(false),
    runnerId: text('runner_id'),
    workingCopyReleasedAt: timestamptz('working_copy_released_at'),
    resolvedAt: timestamptz('resolved_at'),
    readAt: timestamptz('read_at'),
    reopenedAt: timestamptz('reopened_at'),
    lastWordsAt: timestamptz('last_words_at'),
    version: integer('version').notNull().default(0),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique('chat_workspace_id_id_key').on(table.workspaceId, table.id),
    index('chat_team_starter_idx').on(
      table.teamId,
      table.startedById,
      table.updatedAt,
      table.id,
    ),
    uniqueIndex('chat_agent_main_uidx')
      .on(table.agentId)
      .where(sql`${table.scope} = 'main'`),
    index('chat_agent_idx').on(table.agentId),
    uniqueIndex('chat_thread_started_from_uidx')
      .on(table.agentId, table.startedFrom)
      .where(sql`${table.startedFrom} is not null`),
    index('chat_large_session_idx')
      .on(table.lastRunEndedAt)
      .where(
        sql`${table.agentId} is not null and ${table.sessionId} is not null and ${table.currentRunId} is null`,
      ),
    check(
      'chat_private_is_somebodys',
      sql`${table.scope} <> 'private' or ${table.startedById} is not null`,
    ),
    check(
      'chat_only_a_thread_starts_from_a_message',
      sql`${table.startedFrom} is null or ${table.scope} = 'thread'`,
    ),
    check(
      'chat_only_a_thread_is_for_a_question',
      sql`${table.question} is null or (${table.scope} = 'thread' and ${table.startedFrom} is null)`,
    ),
    check(
      'chat_only_a_thread_of_its_own_starts_in_the_team',
      sql`not ${table.startedInTeam} or (${table.scope} = 'thread' and ${table.startedFrom} is null and ${table.question} is null)`,
    ),
    check(
      'chat_shared_names_an_agent',
      sql`${table.scope} = 'private' or ${table.agentId} is not null`,
    ),
  ],
);

export const chatMessage = pgTable(
  'chat_message',
  {
    chatId: text('chat_id')
      .notNull()
      .references(() => chat.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    kind: chatMessageKind('kind').notNull(),
    body: text('body').notNull(),
    // What Spotlight tells the agent under the body.
    notice: text('notice'),
    at: timestamptz('at').notNull(),
    authorId: text('author_id'),
    runId: text('run_id'),
    traces: jsonb('traces').$type<TraceRow[]>().notNull().default([]),
    proposal: jsonb('proposal').$type<ProposalRow>(),
    pullRequest: jsonb('pull_request').$type<ChatPullRequestRow>(),
    taskEnding: jsonb('task_ending').$type<TaskEndingRow>(),
    wakeUp: jsonb('wake_up').$type<WakeUpRow>(),
    renewal: jsonb('renewal').$type<RenewalRow>(),
    skippedLook: jsonb('skipped_look').$type<SkippedLookRow>(),
    approval: jsonb('approval').$type<ApprovalRow>(),
    timeZone: text('time_zone'),
    fromOutside: boolean('from_outside').notNull().default(false),
    acknowledgedAt: timestamptz('acknowledged_at'),
    acknowledgedByRunId: text('acknowledged_by_run_id'),
  },
  (table) => [
    check('chat_message_position_not_negative', sql`${table.position} >= 0`),
    primaryKey({ columns: [table.chatId, table.position] }),
    index('chat_message_run_idx').on(table.runId),
    check(
      'chat_message_opened_names_a_pull_request',
      sql`(${table.kind}::text = 'opened') = (${table.pullRequest} is not null)`,
    ),
    check(
      'chat_message_only_a_message_or_a_note_has_a_notice',
      sql`${table.notice} is null or ${table.kind}::text in ('message', 'noted')`,
    ),
    check(
      'chat_message_only_a_task_tells_from_outside',
      sql`not ${table.fromOutside} or ${table.kind}::text = 'happened'`,
    ),
    check(
      'chat_message_task_ended_names_an_ending',
      sql`(${table.kind}::text = 'task-ended') = (${table.taskEnding} is not null)`,
    ),
    check(
      'chat_message_wake_up_names_a_cause',
      sql`(${table.kind}::text = 'wake-up') = (${table.wakeUp} is not null)`,
    ),
    check(
      'chat_message_renewed_has_a_summary',
      sql`(${table.kind}::text = 'renewed') = (${table.renewal} is not null)`,
    ),
    check(
      'chat_message_look_skipped_names_its_tasks',
      sql`(${table.kind}::text = 'look-skipped') = (${table.skippedLook} is not null)`,
    ),
    check(
      'chat_message_approval_has_its_request',
      sql`(${table.kind}::text = 'approval') = (${table.approval} is not null)`,
    ),
  ],
);

export const chatAttachment = pgTable(
  'chat_attachment',
  {
    id: text('id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chat.id, { onDelete: 'cascade' }),
    messagePosition: integer('message_position').notNull(),
    place: integer('place').notNull(),
    name: text('name').notNull(),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    check('chat_attachment_place_not_negative', sql`${table.place} >= 0`),
    check('chat_attachment_size_not_negative', sql`${table.size} >= 0`),
    index('chat_attachment_chat_idx').on(table.chatId, table.messagePosition),
  ],
);

// The last words of each run in a chat with a named agent, so that the agent can find them again.
export const chatReply = pgTable(
  'chat_reply',
  {
    runId: text('run_id').primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chat.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    at: timestamptz('at').notNull(),
  },
  (table) => [index('chat_reply_chat_idx').on(table.chatId, table.at)],
);

// When each person last read a chat that a team shares. A private chat keeps this itself.
export const chatReading = pgTable(
  'chat_reading',
  {
    chatId: text('chat_id')
      .notNull()
      .references(() => chat.id, { onDelete: 'cascade' }),
    personId: text('person_id').notNull(),
    readAt: timestamptz('read_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.chatId, table.personId] })],
);

export const chatMark = pgTable(
  'chat_mark',
  {
    workspaceId: text('workspace_id').notNull(),
    chatId: text('chat_id').notNull(),
    kind: text('kind').notNull(),
    value: text('value').notNull(),
    finds: boolean('finds').notNull(),
    // The agent whose thread it finds. Null for a chat of one person.
    agentId: text('agent_id'),
    viaTeamId: text('via_team_id'),
  },
  (table) => [
    foreignKey({
      name: 'chat_mark_chat_fk',
      columns: [table.workspaceId, table.chatId],
      foreignColumns: [chat.workspaceId, chat.id],
    }).onDelete('cascade'),
    primaryKey({ columns: [table.chatId, table.kind, table.value] }),
    uniqueIndex('chat_mark_finding_uidx')
      .on(table.workspaceId, table.kind, table.value)
      .where(sql`${table.finds} and ${table.agentId} is null`),
    uniqueIndex('chat_mark_agent_finding_uidx')
      .on(table.workspaceId, table.kind, table.value, table.agentId)
      .where(sql`${table.finds} and ${table.agentId} is not null`),
  ],
);
