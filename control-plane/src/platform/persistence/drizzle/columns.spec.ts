import { json, jsonb } from '@platform/persistence/drizzle/columns';
import { pgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

const stored = pgTable('stored', { json: json('json'), jsonb: jsonb('jsonb') });

describe.each([stored.json, stored.jsonb])('a $columnType column', (column) => {
  // Postgres takes a NUL in a json, and only fails once a query looks into it.
  it('sends a value as JSON, without what Postgres refuses', () => {
    expect(column.mapToDriverValue({ a: ['\0', '\ud800', 1] })).toBe(
      '{"a":["\ufffd","\ufffd",1]}',
    );
  });
});
