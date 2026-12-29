import { ROUTINE_AUTHORS } from '@agents/domain/value-objects/routine-author.vo';
import type { StoredSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { ROUTINE_STATES } from '@agents/domain/value-objects/routine-state';
import { WAKE_UP_PLACES } from '@agents/domain/value-objects/wake-up-place.vo';
import {
  jsonb,
  literals,
  timestamptz,
} from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const routine = pgTable(
  'routine',
  {
    id: text('id').primaryKey(),
    agentId: text('agent_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    authorKind: text('author_kind', { enum: ROUTINE_AUTHORS }).notNull(),
    authorId: text('author_id'),
    // Its key in Terraform. Null for one that was planned here.
    key: text('key'),
    declaredIn: integer('declared_in'),
    title: text('title').notNull(),
    instruction: text('instruction').notNull(),
    schedule: jsonb('schedule').$type<StoredSchedule>().notNull(),
    // The event that wakes the agent. Null for one with a time.
    event: text('event'),
    placeKind: text('place_kind', { enum: WAKE_UP_PLACES }).notNull(),
    placeReference: text('place_reference'),
    personId: text('person_id'),
    state: text('state', { enum: ROUTINE_STATES }).notNull(),
    nextDueAt: timestamptz('next_due_at'),
    turns: integer('turns').notNull(),
    failures: integer('failures').notNull(),
    idleTurns: integer('idle_turns').notNull(),
    countedWakeUpId: text('counted_wake_up_id'),
    createdAt: timestamptz('created_at').notNull(),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('routine_agent_key_idx')
      .on(table.agentId, table.key)
      .where(sql`${table.key} is not null`),
    index('routine_agent_idx').on(table.agentId, table.createdAt),
    index('routine_due_idx')
      .on(table.nextDueAt)
      .where(sql`${table.nextDueAt} is not null`),
    index('routine_event_idx')
      .on(table.teamId, table.event)
      .where(sql`${table.event} is not null`),
    check(
      'routine_known_values',
      sql`${table.state} in (${literals(ROUTINE_STATES)}) and ${table.authorKind} in (${literals(ROUTINE_AUTHORS)}) and ${table.placeKind} in (${literals(WAKE_UP_PLACES)})`,
    ),
    check(
      'routine_declared_with_key',
      sql`(${table.key} is null) = (${table.declaredIn} is null)`,
    ),
  ],
);
