import { type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/**
 * The value of a jsonb that holds neither null nor the JSON null, or null where its text takes more bytes than `most`. Postgres measures the text
 * before it sends it: a text that Node cannot hold throws where nothing can catch it, and ends the process.
 */
export const jsonbWithin = (column: AnyPgColumn, most: number): SQL =>
  // Without `offset 0` Postgres would write the text twice.
  sql`(select case when octet_length(written.text) <= ${most}::int then written.text end from (select ${column}::text as text offset 0) as written)`.mapWith(
    (text: string): unknown => JSON.parse(text),
  );
