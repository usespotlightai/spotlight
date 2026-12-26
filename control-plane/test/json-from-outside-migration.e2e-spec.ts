import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fieldOf } from '@platform/json/field-of';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const MIGRATION = readFileSync(
  join(__dirname, '..', 'drizzle', '20261225182553_json_from_outside.sql'),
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

const asBefore = async () => {
  for (const [table, column] of COLUMNS) {
    await rowsOf(
      `alter table ${table} alter column ${column} set data type jsonb`,
    );
  }
};

const migrate = async (migration = MIGRATION) => {
  const client = new Client({ connectionString: database.url });
  const warned: string[] = [];
  client.on('notice', ({ message }) => warned.push(message ?? ''));
  await client.connect();

  try {
    await client.query('begin');

    for (const statement of migration.split('--> statement-breakpoint')) {
      await client.query(statement);
    }

    const { rows } = await client.query<{ lock_timeout: string }>(
      'show lock_timeout',
    );
    await client.query('commit');

    return { warned, lockTimeout: rows[0]?.lock_timeout };
  } finally {
    await client.end();
  }
};

describe('the migration of JSON from outside to json', () => {
  it.each(COLUMNS)(
    'gives up where something holds on to %s, with nothing changed',
    async (table) => {
      await asBefore();
      const before = await typesOf();

      await database.db.transaction(async (holding) => {
        await holding.execute(
          sql.raw(`lock table ${table} in row exclusive mode`),
        );

        const refused = await migrate(
          MIGRATION.replace(`'10s'`, `'100ms'`),
        ).catch((error: unknown) => error);

        expect(fieldOf(refused, 'code')).toBe('55P03');
        // Before it has rewritten a table.
        expect(fieldOf(refused, 'where')).toContain('LOCK TABLE');
      });

      expect(await typesOf()).toEqual(before);
    },
  );

  it('keeps every value, except one whose text is larger than a server can handle, and says which', async () => {
    await asBefore();
    // The text of the second takes 547 MB. The third takes 78 MB, and stays.
    const values = [
      `'{"b": 1, "a": [1e308]}'::jsonb`,
      numbers(1_760_000),
      numbers(250_000),
    ];
    for (const [at, value] of values.entries()) {
      await rowsOf(
        `insert into tool_use (use_id, run_id, attempt, tool, inputs, output, failed, at)
         values ('use_${at}', 'run_1', 1, 'meter.record', ${value}, '', false, now())`,
      );
    }
    // The text does not compress, so it is stored in more than 16 kB. Each control character takes six in the text, so 540 MB.
    await rowsOf(
      `insert into effect (scope, key, fingerprint, state, settled_at, result)
       values ('s', 'none', 'f', 'settled', now(), null),
              ('s', 'text', 'f', 'settled', now(), (select to_jsonb(string_agg(md5(n::text), '')) from generate_series(1, 2000) as n)),
              ('s', 'large', 'f', 'settled', now(), ${numbers(1_760_000)}),
              ('s', 'controls', 'f', 'settled', now(), to_jsonb(repeat(chr(1), 90_000_000)))`,
    );
    await rowsOf(
      `insert into hook_firing (id, hook_id, workspace_id, team_id, task_id, station_key, "on", occurrence, event, matched, cause, link, steps, state, attempts, due_at, fired_at)
       values ('firing_1', 'hook_1', 'ws_1', 'team_1', 'task_1', 'build', 'tool.used', 'o', jsonb_build_object('tool', 'meter.record', 'inputs', jsonb_build_object('values', ${numbers(1_760_000)}), 'output', null, 'failed', false), true, '{}', '{}', '[]', 'pending', 0, now(), now())`,
    );

    const { warned, lockTimeout } = await migrate();

    expect(lockTimeout).toBe('0');
    expect(
      warned.map((each) => each.replace(/(?<=\d)\d{7,8} bytes$/, '…')),
    ).toEqual(
      [
        ['effect s large', '5'],
        ['effect s controls', '9'],
        ['hook_firing firing_1', '5'],
        ['tool_use use_1', '5'],
      ].map(
        ([place, size]) =>
          `Replaced the JSON of ${place}, whose text takes about ${size}…`,
      ),
    );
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
      {
        use_id: 'use_2',
        bytes: 250_000 * 311,
        begins: '[1000000000000000000',
      },
    ]);
    expect(
      await rowsOf(
        `select key, octet_length(result::text) as bytes from effect order by key`,
      ),
    ).toEqual([
      { key: 'controls', bytes: 'null'.length },
      { key: 'large', bytes: 'null'.length },
      { key: 'none', bytes: null },
      { key: 'text', bytes: 2_000 * 32 + 2 },
    ]);
    expect(await rowsOf(`select event from hook_firing`)).toEqual([
      {
        event: {
          tool: 'meter.record',
          inputs: {},
          output: null,
          failed: false,
        },
      },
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
