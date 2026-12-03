import { timestamptz } from '@platform/persistence/drizzle/columns';
import type { JsonObject } from '@shared-kernel/domain/json-value';
import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
} from 'drizzle-orm/pg-core';

// One row per station that runs a variant: a station runs at most one at a time.
export const stationVariant = pgTable(
  'station_variant',
  {
    stationId: text('station_id').primaryKey(),
    id: text('id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    lineId: text('line_id').notNull(),
    block: jsonb('block').$type<JsonObject>().notNull(),
    share: doublePrecision('share').notNull(),
    openedAt: timestamptz('opened_at').notNull(),
    endsAt: timestamptz('ends_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check(
      'station_variant_share_check',
      sql`${table.share} >= 0.2 and ${table.share} <= 0.5`,
    ),
  ],
);
