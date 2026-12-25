import { storableJson } from '@platform/persistence/storable';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

export const inList = (column: SQLWrapper, values: readonly string[]): SQL =>
  sql`${column} in (select jsonb_array_elements_text(${storableJson(values)}::jsonb))`;

/** The values go as one parameter, so however many there are, the query stays within the 65,535 it may have. */
export const notInList = (column: SQLWrapper, values: readonly string[]): SQL =>
  sql`${column} not in (select jsonb_array_elements_text(${storableJson(values)}::jsonb))`;
