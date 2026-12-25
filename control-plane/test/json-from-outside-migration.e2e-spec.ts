import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const MIGRATION = readFileSync(
  join(__dirname, '..', 'drizzle', '20261225165721_json_from_outside.sql'),
  'utf8',
);

const COLUMNS = [
  ['effect', 'result'],
  ['event_outbox', 'payload'],
  ['hook_firing', 'event'],
  ['inbound_delivery', 'body'],
  ['tool_use', 'inputs'],
] as const;

let database: TestDatabase;

beforeAll(async () => {
  database = await openDatabase('json_from_outside');
}, 60_000);

afterAll(async () => {
  await database.close();
});

const rowsOf = async (query: string) =>
  (await database.db.execute(sql.raw(query))).rows;

const typesOf = () =>
  rowsOf(
    `select table_name, column_name, data_type from information_schema.columns
     where (table_name, column_name) in (${COLUMNS.map(([table, column]) => `('${table}', '${column}')`).join()})
     order by table_name`,
  );

const numbers = (count: number) =>
  `(select jsonb_agg(1e308) from generate_series(1, ${count}))`;

describe('the migration of JSON from outside to json', () => {
  it('keeps every value, except one whose text is larger than a server or Postgres can handle', async () => {
    for (const [table, column] of COLUMNS) {
      await rowsOf(
        `alter table ${table} alter column ${column} set data type jsonb`,
      );
    }
    // The text of the second takes 547 MB, and that of the third more than 1 GB. The fourth takes 109 MB, and stays.
    const values = [
      `'{"b": 1, "a": [1e308]}'::jsonb`,
      numbers(1_760_000),
      numbers(3_600_000),
      numbers(350_000),
    ];
    for (const [at, value] of values.entries()) {
      await rowsOf(
        `insert into tool_use (use_id, run_id, attempt, tool, inputs, output, failed, at)
         values ('use_${at}', 'run_1', 1, 'meter.record', ${value}, '', false, now())`,
      );
    }
    await rowsOf(
      `insert into effect (scope, key, fingerprint, state, settled_at, result)
       values ('s', 'none', 'f', 'settled', now(), null), ('s', 'large', 'f', 'settled', now(), ${numbers(1_760_000)})`,
    );
    await rowsOf(
      `insert into hook_firing (id, hook_id, workspace_id, team_id, task_id, station_key, "on", occurrence, event, matched, cause, link, steps, state, attempts, due_at, fired_at)
       values ('firing_1', 'hook_1', 'ws_1', 'team_1', 'task_1', 'build', 'tool.used', 'o', jsonb_build_object('tool', 'meter.record', 'inputs', jsonb_build_object('values', ${numbers(3_600_000)}), 'failed', false), true, '{}', '{}', '[]', 'pending', 0, now(), now())`,
    );

    await database.db.transaction(async (tx) => {
      for (const statement of MIGRATION.split('--> statement-breakpoint')) {
        await tx.execute(sql.raw(statement));
      }
    });

    expect(await typesOf()).toEqual(
      COLUMNS.map(([table_name, column_name]) => ({
        table_name,
        column_name,
        data_type: 'json',
      })),
    );
    expect(
      await rowsOf(
        `select use_id, octet_length(inputs::text) as bytes, left(inputs::text, 20) as begins from tool_use order by use_id`,
      ),
    ).toEqual([
      {
        use_id: 'use_0',
        bytes: `{"a": [], "b": 1}`.length + 309,
        begins: `{"a": [1000000000000`,
      },
      { use_id: 'use_1', bytes: 2, begins: '{}' },
      { use_id: 'use_2', bytes: 2, begins: '{}' },
      {
        use_id: 'use_3',
        bytes: 350_000 * 311,
        begins: '[1000000000000000000',
      },
    ]);
    expect(
      await rowsOf(
        `select key, result, result is null as missing from effect order by key`,
      ),
    ).toEqual([
      { key: 'large', result: null, missing: false },
      { key: 'none', result: null, missing: true },
    ]);
    expect(await rowsOf(`select event from hook_firing`)).toEqual([
      { event: { tool: 'meter.record', inputs: {}, failed: false } },
    ]);
  }, 120_000);

  it('still takes a jsonb, as a server from before the migration writes', async () => {
    await rowsOf(
      `insert into inbound_delivery (integration, id, headers, body, state, attempts, due_at, received_at)
       values ('github', 'd_1', '{}', '{"a": 1}'::jsonb, 'pending', 0, now(), now())`,
    );

    expect(await rowsOf(`select body from inbound_delivery`)).toEqual([
      { body: { a: 1 } },
    ]);
  });
});
