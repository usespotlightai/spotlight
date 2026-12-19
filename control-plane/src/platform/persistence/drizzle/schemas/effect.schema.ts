import { literals, timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core';

export const EFFECT_STATES = ['started', 'settled'] as const;

export const effect = pgTable(
  'effect',
  {
    scope: text('scope').notNull(),
    key: text('key').notNull(),
    fingerprint: text('fingerprint').notNull(),
    state: text('state', { enum: EFFECT_STATES }).notNull(),
    result: jsonb('result'),
    startedAt: timestamptz('started_at').defaultNow().notNull(),
    settledAt: timestamptz('settled_at'),
  },
  (table) => [
    primaryKey({ columns: [table.scope, table.key] }),
    index('effect_started_at_idx').on(table.startedAt),
    // Finds the effects under a scope prefix whatever the collation of the database.
    index('effect_scope_pattern_idx').using(
      'btree',
      table.scope.op('text_pattern_ops'),
    ),
    check(
      'effect_state_known',
      sql`${table.state} in (${literals(EFFECT_STATES)})`,
    ),
    check(
      'effect_settled_when_settled',
      sql`(${table.state} = 'settled') = (${table.settledAt} is not null)`,
    ),
  ],
);
