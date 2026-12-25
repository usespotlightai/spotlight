import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { jsonbWithin } from '@platform/persistence/drizzle/jsonb-within';
import { jsonbTextBytes } from '@platform/persistence/jsonb-text';
import { storableJson } from '@platform/persistence/storable';
import { sql } from 'drizzle-orm';
import { jsonb, pgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';

const EDGES = [
  0,
  -0,
  1,
  0.1,
  1e20,
  1e21,
  1.234e21,
  1e-6,
  1e-7,
  1.5e-7,
  Number.MAX_VALUE,
  Number.MIN_VALUE,
  Number.EPSILON,
  2.2250738585072014e-308,
];

// Every exponent, with a short and a long mantissa.
const EXPONENTS = Array.from({ length: 616 }, (_, at) => at - 308).flatMap(
  (exponent) => [
    Number(`1e${exponent}`),
    Number(`-9.8e${exponent}`),
    Number(`1.7976931348623157e${exponent}`),
  ],
);

describe('the size of a jsonb text (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  it('is what Postgres says, for numbers, texts and lists of every kind', async () => {
    const values: readonly unknown[] = [
      ...EDGES,
      ...EXPONENTS,
      EXPONENTS,
      { a: [{ 'b"': '1e+300,:' }, [], {}, null, true], '\\': '\\"' },
      'a\u0000b\u0001\u001f\n\u007f\u2028 é 🚀 \\u0001 "',
      '🚀'.slice(0, 1),
    ];
    const jsons = values.map(storableJson);
    const { rows } = await db.execute<{ bytes: number }>(
      sql`select octet_length(each.value::jsonb::text) as bytes from unnest(${sql.param(jsons)}::text[]) with ordinality as each(value, at) order by each.at`,
    );

    expect(jsons.map(jsonbTextBytes)).toEqual(rows.map((row) => row.bytes));
  });

  it('is sent up to the limit, and not one byte above it', async () => {
    const small = pgTable('small', { value: jsonb('value') });
    const written = '{"a": 1}';
    const within = async (most: number) => {
      const { rows } = await db.execute<{ text: string | null }>(
        sql`with small as (select ${written}::jsonb as value) select ${jsonbWithin(small.value, most)} as text from small`,
      );

      return rows[0]?.text;
    };

    await expect(within(written.length)).resolves.toBe(written);
    await expect(within(written.length - 1)).resolves.toBeNull();
  });
});
