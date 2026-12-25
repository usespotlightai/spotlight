import { storableJson } from '@platform/persistence/storable';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  customType,
  numeric,
  type PgNumericNumberBuilderInitial,
  type PgTimestampBuilderInitial,
  timestamp,
} from 'drizzle-orm/pg-core';

export const timestamptz = (name: string): PgTimestampBuilderInitial<string> =>
  timestamp(name, { withTimezone: true, precision: 3, mode: 'date' });

export const amount = (name: string): PgNumericNumberBuilderInitial<string> =>
  numeric(name, { precision: 24, scale: 12, mode: 'number' });

// Drizzle's own jsonb sends what Postgres refuses, such as a NUL an agent printed, and the whole row fails.
export const jsonb = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => 'jsonb',
  toDriver: storableJson,
});

export const literals = (values: readonly string[]): SQL =>
  sql.raw(values.map((value) => `'${value.replaceAll("'", "''")}'`).join(', '));

export const isCurrencyCode = (column: AnyPgColumn): SQL =>
  sql`${column} ~ '^[A-Z]{3}$'`;
