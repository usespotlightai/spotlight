import { amount, timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core';

export const agentSpend = pgTable(
  'agent_spend',
  {
    agentId: text('agent_id').notNull(),
    // As in 2027-01, in UTC.
    month: text('month').notNull(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    stopped: boolean('stopped').notNull(),
    // Its own work rests, as it is close to its ceiling.
    resting: boolean('resting').notNull().default(false),
    heldSince: timestamptz('held_since'),
    // The ceilings, in dollars, that the team heard the agent reached.
    announced: integer('announced').array().notNull(),
    // Those that the team heard it came close to.
    warned: integer('warned')
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    primaryKey({ columns: [table.agentId, table.month] }),
    index('agent_spend_held_idx')
      .on(table.month)
      .where(sql`${table.stopped} or ${table.resting}`),
  ],
);

export const agentCharge = pgTable(
  'agent_charge',
  {
    agentId: text('agent_id').notNull(),
    // A wake-up, or a run that no wake-up started.
    key: text('key').notNull(),
    month: text('month').notNull(),
    dollars: amount('dollars').notNull(),
    state: text('state', { enum: ['reserved', 'settled'] }).notNull(),
    estimated: boolean('estimated').notNull(),
    chargedAt: timestamptz('charged_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.agentId, table.key] }),
    foreignKey({
      columns: [table.agentId, table.month],
      foreignColumns: [agentSpend.agentId, agentSpend.month],
    }).onDelete('cascade'),
    index('agent_charge_key_idx').on(table.key),
    index('agent_charge_month_idx').on(table.agentId, table.month),
    index('agent_charge_reserved_idx')
      .on(table.chargedAt)
      .where(sql`${table.state} = 'reserved'`),
  ],
);
