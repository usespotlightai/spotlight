import { timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, smallint } from 'drizzle-orm/pg-core';

// How far the dev clock runs ahead. app_now() reads it only on connections of a control plane with SPOTLIGHT_DEV_CLOCK.
export const devClock = pgTable(
  'dev_clock',
  {
    id: smallint('id').primaryKey().default(1),
    aheadMs: bigint('ahead_ms', { mode: 'number' }).notNull(),
    movedAt: timestamptz('moved_at').notNull(),
  },
  (table) => [
    check('dev_clock_single_row', sql`${table.id} = 1`),
    check('dev_clock_ahead', sql`${table.aheadMs} >= 0`),
  ],
);
