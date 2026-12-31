import { jsonb, timestamptz } from '@platform/persistence/drizzle/columns';
import type { JsonObject, JsonValue } from '@shared-kernel/domain/json-value';
import type { CheckoutHeadParts } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import {
  TASK_NOTE_FORMS,
  TASK_NOTE_KINDS,
} from '@work/domain/entities/task-note.entity';
import type { ApprovalStatus } from '@work/domain/lifecycles/approval.lifecycle';
import { HOLD_ENDS, type HoldEnd } from '@work/domain/value-objects/hold-end';
import { HOLD_VERDICTS } from '@work/domain/value-objects/hold-verdict';
import { SPOTLIGHT_QUESTIONS } from '@work/domain/value-objects/spotlight-question';
import { VOICE_KINDS } from '@work/domain/value-objects/voice.vo';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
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

export interface AnchorRow {
  readonly body: string;
  readonly path: string | null;
  readonly from: number | null;
  readonly to: number | null;
  readonly reviewComment: string | null;
  readonly pullRequest?: string | null;
}

export type ApprovalSubjectRow =
  | {
      readonly kind: 'tool-call';
      readonly tool: string;
      readonly inputs: Readonly<Record<string, JsonValue>>;
      readonly shapes: Readonly<Record<string, JsonObject>>;
    }
  | {
      readonly kind: 'harness-permission';
      readonly harness: string;
      readonly asks: string;
      readonly title: string;
      readonly input: string;
      readonly called: {
        readonly server: string | null;
        readonly tool: string;
      } | null;
    };

export interface ApprovalRow {
  readonly subject: ApprovalSubjectRow;
  // Null in a chat.
  readonly stationId: string | null;
  readonly because: string;
  readonly status: ApprovalStatus;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly reason: string | null;
  readonly spent: boolean;
  readonly edited?: Readonly<Record<string, JsonValue>> | null;
  readonly intent?: string | null;
  readonly askedOf?: string | null;
}

export interface DeferredMoveRow {
  readonly to: string;
  // What the line's move says when made, for the happening that deferred it; absent on rows kept before R11-P3-49.
  readonly why?: string | null;
  readonly happening?: string | null;
}

export interface NoteMoveRow {
  readonly to: string;
  readonly by: string;
  readonly who: string | null;
  readonly why: string | null;
  // The happening key of a move the line made for one; absent on older rows the backfill could not name.
  readonly happening?: string | null;
}

export interface ConnectionAskRow {
  readonly teamId: string;
  readonly integration: string;
  readonly integrationName: string;
  readonly personId: string;
  readonly met: boolean;
  // Absent on older rows.
  readonly newHost?: string | null;
}

export interface FailureRow {
  readonly source: string;
  readonly code: string;
  readonly occurrences: number;
}

export interface ResumptionRow {
  readonly next: HoldEnd;
  readonly station: string;
  readonly summary: string | null;
}

export const taskNoteKind = pgEnum('task_note_kind', TASK_NOTE_KINDS);
export const taskNoteForm = pgEnum('task_note_form', TASK_NOTE_FORMS);
export const voice = pgEnum('voice', VOICE_KINDS);

export const task = pgTable(
  'task',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    stationId: text('station_id').notNull(),
    title: text('title').notNull(),
    branch: text('branch').notNull(),
    base: text('base'),
    description: text('description'),
    rank: text('rank').notNull().default('i'),
    originStationId: text('origin_station_id'),
    createdById: text('created_by_id'),
    openedFrom: text('opened_from').notNull(),
    proposedInChatId: text('proposed_in_chat_id'),
    proposedInPosition: integer('proposed_in_position'),
    proposedByTaskId: text('proposed_by_task_id'),
    proposedByNumber: integer('proposed_by_number'),
    assigneeId: text('assignee_id'),
    currentRunId: text('current_run_id'),
    sessionId: text('session_id'),
    runnerId: text('runner_id'),
    reviewedPullRequest: text('reviewed_pull_request'),
    reviewFromOutside: boolean('review_from_outside').notNull().default(false),
    moveHeldTo: text('move_held_to'),
    moveHeldWhy: text('move_held_why'),
    moveHeldHappening: text('move_held_happening'),
    notStartedStationId: text('not_started_station_id'),
    notStartedHarness: text('not_started_harness'),
    finishedAt: timestamptz('finished_at'),
    workingCopyReleasedAt: timestamptz('working_copy_released_at'),
    revision: integer('revision').notNull().default(0),
    isSetup: boolean('is_setup').notNull().default(false),
    setupOpen: boolean('setup_open').notNull().default(false),
    unreadAsk: boolean('unread_ask').notNull().default(false),
    draftGeneration: integer('draft_generation').notNull().default(0),
    awaitedTurnAttempt: integer('awaited_turn_attempt'),
    awaitedTurnSuggestion: text('awaited_turn_suggestion'),
    awaitedTurnSuggestionNote: text('awaited_turn_suggestion_note'),
    answeredTurnAt: timestamptz('answered_turn_at'),
    blockedBy: text('blocked_by')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    completedBlockers: text('completed_blockers')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    agentCommands: text('agent_commands')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    followerAgentId: text('follower_agent_id'),
    followerAgentName: text('follower_agent_name'),
    // Text from outside led to it, so its agent may only answer there.
    followerOnlyAnswers: boolean('follower_only_answers')
      .notNull()
      .default(false),
    // It follows the task as the default agent of the line.
    followerForLine: boolean('follower_for_line').notNull().default(false),
    // Something outside opened it, or text from outside led to its proposal. Null for a task that is older than this column, or that
    // a server opened that does not know it.
    ledFromOutside: boolean('led_from_outside'),
    // The goal that its agent started it for.
    goalId: text('goal_id'),
    // The agent started it, and nobody asked for it.
    agentOnItsOwn: boolean('agent_on_its_own').notNull().default(false),
    // Set while its agent gets the open question before people do.
    agentAnswersUntil: timestamptz('agent_answers_until'),
    version: integer('version').notNull().default(0),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
    updatedAt: timestamptz('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique('task_workspace_id_id_key').on(table.workspaceId, table.id),
    foreignKey({
      name: 'task_station_fk',
      columns: [table.stationId],
      foreignColumns: [workStation.stationId],
    }).onDelete('restrict'),
    uniqueIndex('task_proposed_in_uidx').on(
      table.proposedInChatId,
      table.proposedInPosition,
    ),
    uniqueIndex('task_proposed_by_uidx').on(
      table.proposedByTaskId,
      table.proposedByNumber,
    ),
    check(
      'task_proposed_in_names_both',
      sql`(${table.proposedInChatId} is null) = (${table.proposedInPosition} is null)`,
    ),
    check(
      'task_proposed_by_names_both',
      sql`(${table.proposedByTaskId} is null) = (${table.proposedByNumber} is null)`,
    ),
    check(
      'task_proposed_once',
      sql`${table.proposedInChatId} is null or ${table.proposedByTaskId} is null`,
    ),
    check(
      'task_follower_has_a_name',
      sql`(${table.followerAgentId} is null) = (${table.followerAgentName} is null)`,
    ),
    check(
      'task_follower_only_answers_when_it_follows',
      sql`not ${table.followerOnlyAnswers} or ${table.followerAgentId} is not null`,
    ),
    check(
      'task_follower_for_line_when_it_follows',
      sql`not ${table.followerForLine} or ${table.followerAgentId} is not null`,
    ),
    check(
      'task_agent_answers_when_it_follows',
      sql`${table.agentAnswersUntil} is null or ${table.followerAgentId} is not null`,
    ),
    index('task_agent_answers_until_idx')
      .on(table.agentAnswersUntil)
      .where(sql`${table.agentAnswersUntil} is not null`),
    index('task_follower_agent_idx')
      .on(table.followerAgentId, table.createdAt)
      .where(sql`${table.followerAgentId} is not null`),
    index('task_goal_idx')
      .on(table.goalId, table.createdAt)
      .where(sql`${table.goalId} is not null`),
    index('task_station_idx').on(table.stationId, table.rank),
    index('task_origin_station_idx').on(table.originStationId),
    index('task_workspace_idx').on(table.workspaceId),
    index('task_blocked_by_idx')
      .using('gin', table.blockedBy)
      .where(sql`cardinality(${table.blockedBy}) > 0`),
    index('task_completed_blockers_idx')
      .using('gin', table.completedBlockers)
      .where(sql`cardinality(${table.completedBlockers}) > 0`),
    index('task_workspace_assignee_idx').on(
      table.workspaceId,
      table.assigneeId,
    ),
    uniqueIndex('task_workspace_branch_uidx').on(
      table.workspaceId,
      table.branch,
    ),
  ],
);

export const taskNote = pgTable(
  'task_note',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    station: text('station'),
    stationId: text('station_id').notNull(),
    body: text('body').notNull(),
    // What Spotlight found under a station's note, which the body ends with after the note's own words (R11-P3-59).
    notice: text('notice'),
    at: timestamptz('at').notNull(),
    voice: voice('voice').notNull().default('station'),
    agentId: text('agent_id'),
    agentName: text('agent_name'),
    // The agents a person tagged in it.
    tagged: jsonb('tagged')
      .$type<readonly { readonly id: string; readonly name: string }[]>()
      .notNull()
      .default([]),
    authorId: text('author_id'),
    source: text('source'),
    coAuthorIds: text('co_author_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    runId: text('run_id'),
    kind: taskNoteKind('kind').notNull(),
    closesConversation: boolean('closes_conversation').notNull().default(false),
    form: taskNoteForm('form').notNull().default('words'),
    anchor: jsonb('anchor').$type<AnchorRow>(),
    approval: jsonb('approval').$type<ApprovalRow>(),
    failure: jsonb('failure').$type<FailureRow>(),
    deferredMove: jsonb('deferred_move').$type<DeferredMoveRow>(),
    move: jsonb('move').$type<NoteMoveRow>(),
    connectionAsk: jsonb('connection_ask').$type<ConnectionAskRow>(),
    resumption: jsonb('resumption').$type<ResumptionRow>(),
    suggestsClosing: boolean('suggests_closing').notNull().default(false),
    // The last note before a person stopped the run that asked it or waited with it.
    stoppedAfter: integer('stopped_after'),
    // Why Spotlight asked it itself.
    raisedFor: text('raised_for', { enum: SPOTLIGHT_QUESTIONS }),
    // The agent that had the question first, and until when.
    askedFirst: text('asked_first'),
    askedFirstUntil: timestamptz('asked_first_until'),
    // Whether anybody can have written it. Null for a note that is older than this column, or that a server wrote that does not know it.
    fromOutside: boolean('from_outside'),
    // The note with the request that an agent says here what it thinks of.
    viewOn: integer('view_on'),
    answeredAt: timestamptz('answered_at'),
    readAt: timestamptz('read_at'),
    readBy: text('read_by'),
    readByAt: timestamptz('read_by_at'),
    acknowledgedAt: timestamptz('acknowledged_at'),
  },
  (table) => [
    check('task_note_position_not_negative', sql`${table.position} >= 0`),
    primaryKey({ columns: [table.taskId, table.position] }),
    index('task_note_run_idx').on(table.runId),
    // Maintenance reads a station's asks over a window.
    index('task_note_station_ask_idx')
      .on(table.stationId, table.at)
      .where(sql`${table.kind} = 'asked'`),
    index('task_note_closing_idx')
      .on(table.taskId, table.at)
      .where(sql`${table.closesConversation}`),
    index('task_note_connection_ask_idx')
      .on(
        sql`(${table.connectionAsk}->>'personId')`,
        sql`(${table.connectionAsk}->>'integration')`,
      )
      .where(
        sql`${table.connectionAsk} is not null and (${table.connectionAsk}->>'met')::boolean = false`,
      ),
  ],
);

export const taskAttachment = pgTable(
  'task_attachment',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    notePosition: integer('note_position'),
    place: integer('place').notNull(),
    name: text('name').notNull(),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    check('task_attachment_place_not_negative', sql`${table.place} >= 0`),
    check('task_attachment_size_not_negative', sql`${table.size} >= 0`),
    index('task_attachment_task_idx').on(table.taskId, table.notePosition),
  ],
);

export const taskMark = pgTable(
  'task_mark',
  {
    workspaceId: text('workspace_id').notNull(),
    taskId: text('task_id').notNull(),
    kind: text('kind').notNull(),
    value: text('value').notNull(),
    heldSince: timestamptz('held_since').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'task_mark_task_fk',
      columns: [table.workspaceId, table.taskId],
      foreignColumns: [task.workspaceId, task.id],
    }).onDelete('cascade'),
    primaryKey({ columns: [table.taskId, table.kind, table.value] }),
    index('task_mark_mark_idx').on(table.workspaceId, table.kind, table.value),
  ],
);

export const taskPullRequest = pgTable(
  'task_pull_request',
  {
    workspaceId: text('workspace_id').notNull(),
    taskId: text('task_id').notNull(),
    url: text('url').notNull(),
    openedAt: timestamptz('opened_at').notNull(),
    closedAt: timestamptz('closed_at'),
    closeRouted: boolean('close_routed').notNull().default(false),
    routedMerged: boolean('routed_merged'),
    routedAt: timestamptz('routed_at'),
    merged: boolean('merged').notNull().default(false),
    stateAt: timestamptz('state_at'),
  },
  (table) => [
    foreignKey({
      name: 'task_pull_request_task_fk',
      columns: [table.workspaceId, table.taskId],
      foreignColumns: [task.workspaceId, task.id],
    }).onDelete('cascade'),
    primaryKey({ columns: [table.taskId, table.url] }),
    index('task_pull_request_url_idx').on(table.workspaceId, table.url),
  ],
);

export const taskPushedHead = pgTable(
  'task_pushed_head',
  {
    workspaceId: text('workspace_id').notNull(),
    taskId: text('task_id').notNull(),
    repository: text('repository').notNull(),
    commit: text('commit').notNull(),
    pushedAt: timestamptz('pushed_at').notNull(),
    holdsOthersCommits: boolean('holds_others_commits').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'task_pushed_head_task_fk',
      columns: [table.workspaceId, table.taskId],
      foreignColumns: [task.workspaceId, task.id],
    }).onDelete('cascade'),
    primaryKey({ columns: [table.taskId, table.repository] }),
  ],
);

export const holdVerdict = pgEnum('hold_verdict', HOLD_VERDICTS);
export const end = pgEnum('hold_end', HOLD_ENDS);

export const taskHold = pgTable(
  'task_hold',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    taskId: text('task_id').notNull(),
    stationId: text('station_id').notNull(),
    heldBy: text('held_by').notNull(),
    chatId: text('chat_id'),
    fromRunId: text('from_run_id'),
    verdict: holdVerdict('verdict').notNull(),
    turnRunIds: jsonb('turn_run_ids')
      .$type<readonly string[]>()
      .notNull()
      .default([]),
    heldMoveTo: text('held_move_to'),
    heldMoveWhy: text('held_move_why'),
    heldMoveHappening: text('held_move_happening'),
    fromHeads: jsonb('from_heads')
      .$type<readonly CheckoutHeadParts[]>()
      .notNull()
      .default([]),
    toHeads: jsonb('to_heads')
      .$type<readonly CheckoutHeadParts[]>()
      .notNull()
      .default([]),
    end: end('hold_end'),
    startedAt: timestamptz('started_at').notNull(),
    endedAt: timestamptz('ended_at'),
  },
  (table) => [
    foreignKey({
      name: 'task_hold_task_fk',
      columns: [table.workspaceId, table.taskId],
      foreignColumns: [task.workspaceId, task.id],
    }).onDelete('cascade'),
    check(
      'task_hold_for_a_chat_holds_from_no_run',
      sql`${table.chatId} is null or ${table.fromRunId} is null`,
    ),
    check(
      'task_hold_ends_with_an_end',
      sql`(${table.endedAt} is null) = (${table.end} is null)`,
    ),
    uniqueIndex('task_hold_open_uidx')
      .on(table.taskId)
      .where(sql`${table.endedAt} is null`),
    index('task_hold_task_idx').on(table.taskId, table.startedAt),
    index('task_hold_station_idx').on(table.stationId, table.startedAt),
    index('task_hold_chat_idx')
      .on(table.chatId)
      .where(sql`${table.chatId} is not null`),
  ],
);
