import {
  WAKE_UP_CAUSES,
  type OutsideEvent,
} from '@agents/domain/value-objects/wake-up-cause.vo';
import type { WakeUpLane } from '@agents/domain/value-objects/wake-up-lane';
import { WAKE_UP_PLACES } from '@agents/domain/value-objects/wake-up-place.vo';
import {
  WAKE_UP_RESULTS,
  WAKE_UP_STATES,
} from '@agents/domain/value-objects/wake-up-state';
import {
  jsonb,
  literals,
  timestamptz,
} from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const wakeUp = pgTable(
  'wake_up',
  {
    id: text('id').primaryKey(),
    agentId: text('agent_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    placeKind: text('place_kind', { enum: WAKE_UP_PLACES }).notNull(),
    placeReference: text('place_reference'),
    personId: text('person_id'),
    // The queue it waits in: its place as one word, so that no part of it is null in an index.
    placeKey: text('place_key').notNull(),
    state: text('state', { enum: WAKE_UP_STATES }).notNull(),
    // Says something only while it is in flight. A server of an older release lets one go at a time, and leaves it here.
    lane: integer('lane').$type<WakeUpLane>().notNull().default(0),
    runId: text('run_id'),
    outcome: text('outcome', { enum: WAKE_UP_RESULTS }),
    requestedAt: timestamptz('requested_at').notNull(),
    movedAt: timestamptz('moved_at').notNull(),
    closedAt: timestamptz('closed_at'),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('wake_up_waiting_idx')
      .on(table.agentId, table.placeKey)
      .where(sql`${table.state} = 'waiting'`),
    uniqueIndex('wake_up_lane_idx')
      .on(table.agentId, table.lane)
      .where(sql`${table.state} in ('admitted', 'started')`),
    uniqueIndex('wake_up_run_idx').on(table.runId),
    index('wake_up_agent_idx').on(table.agentId, table.requestedAt),
    check(
      'wake_up_known_values',
      sql`${table.state} in (${literals(WAKE_UP_STATES)}) and ${table.placeKind} in (${literals(WAKE_UP_PLACES)})`,
    ),
    check('wake_up_known_lane', sql`${table.lane} between 0 and 3`),
    check(
      'wake_up_outcome_when_ended',
      sql`(${table.state} = 'ended') = (${table.outcome} is not null)`,
    ),
  ],
);

export const wakeUpCause = pgTable(
  'wake_up_cause',
  {
    wakeUpId: text('wake_up_id')
      .notNull()
      .references(() => wakeUp.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    agentId: text('agent_id').notNull(),
    // Names the occurrence, so that it wakes the agent only once.
    key: text('key').notNull(),
    kind: text('kind', { enum: WAKE_UP_CAUSES }).notNull(),
    subject: text('subject').notNull(),
    instruction: text('instruction'),
    late: boolean('late').notNull(),
    routineId: text('routine_id'),
    happened: jsonb('happened').$type<OutsideEvent>(),
  },
  (table) => [
    primaryKey({ columns: [table.wakeUpId, table.position] }),
    uniqueIndex('wake_up_cause_occurrence_idx').on(table.agentId, table.key),
  ],
);
