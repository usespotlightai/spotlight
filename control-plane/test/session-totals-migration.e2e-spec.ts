import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { HARNESS_CONNECTED } from '@runs/domain/value-objects/journal-entry-type';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { requestedByChat } from './support/runs';
import * as schema from './support/schema';

const BACKFILL = readFileSync(
  join(__dirname, '..', 'drizzle', '20261228092049_session_totals.sql'),
  'utf8',
)
  .split('--> statement-breakpoint')
  .filter((each) => each.includes('INSERT INTO'));

let database: TestDatabase;

beforeAll(async () => {
  database = await openDatabase('session_totals');
}, 60_000);

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await database.db.delete(schema.runSessionTotal);
  await database.db.delete(schema.chat);
});

const base64 = (data: string | Uint8Array) =>
  Buffer.from(data).toString('base64');

const connectedTo = (session: string) =>
  base64(JSON.stringify({ protocol: 'acp/1', session }));

let minute = 0;

const chatIn = async (sessionId: string): Promise<string> => {
  const id = randomUUID();

  await database.db.insert(schema.chat).values({
    id,
    workspaceId: 'ws_1',
    teamId: 'team_1',
    startedById: 'user_1',
    title: 'A chat',
    sessionId,
  });

  return id;
};

const runOf = async (
  chatId: string,
  cost: number,
  connected: readonly string[],
): Promise<string> => {
  const id = randomUUID();

  minute += 1;
  const at = new Date(Date.UTC(2026, 8, 17, 9, minute));

  await database.db.insert(schema.run).values({
    id,
    workspaceId: 'ws_1',
    harness: 'dev',
    ...requestedByChat(chatId),
    state: 'completed',
    attempt: 1,
    createdAt: at,
    endedAt: at,
    exitCode: 0,
    spec: {},
  });
  await database.db.insert(schema.runUsage).values({
    runId: id,
    attempt: 1,
    steps: 0,
    errors: 0,
    changedLines: 0,
    tools: { servers: [], skills: [] },
    metered: {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      costs: [],
      unpriced: 0,
    },
    spent: { costs: [{ amount: cost, currency: 'USD' }], unpriced: 0 },
    harnessCost: cost,
    harnessCurrency: 'USD',
  });
  await database.db.insert(schema.runJournalEntry).values(
    connected.map((data, index) => ({
      runId: id,
      attempt: 1,
      seq: index + 1,
      type: HARNESS_CONNECTED,
      at,
      data,
    })),
  );

  return id;
};

const keptAfterBackfill = async () => {
  expect(BACKFILL).toHaveLength(1);

  for (const statement of BACKFILL) {
    await database.db.execute(sql.raw(statement));
  }

  return database.db
    .select({
      runId: schema.runSessionTotal.runId,
      session: schema.runSessionTotal.session,
      amount: schema.runSessionTotal.amount,
    })
    .from(schema.runSessionTotal);
};

describe('the migration that keeps what each session had cost', () => {
  it('keeps the total of the last run in the session that a chat still has', async () => {
    const chatId = await chatIn('session_1');

    await runOf(chatId, 0.5, [connectedTo('session_1')]);
    const last = await runOf(chatId, 0.75, [connectedTo('session_1')]);
    await runOf(chatId, 2, [connectedTo('session_2')]);

    expect(await keptAfterBackfill()).toEqual([
      { runId: last, session: 'session_1', amount: 0.75 },
    ]);
  });

  it('takes the name of a session as it is, not as a pattern', async () => {
    const chatId = await chatIn('a_%');

    const own = await runOf(chatId, 0.5, [connectedTo('a_%')]);
    await runOf(chatId, 2, [connectedTo('abc')]);

    expect(await keptAfterBackfill()).toEqual([
      { runId: own, session: 'a_%', amount: 0.5 },
    ]);
  });

  it('passes over entries that cannot be read', async () => {
    const chatId = await chatIn('session_1');

    const last = await runOf(chatId, 0.5, [
      'not base64!',
      'abc',
      base64(Uint8Array.of(0xff, 0xfe, 0x00)),
      connectedTo('session_1'),
    ]);
    await runOf(chatId, 2, ['not base64!']);

    expect(await keptAfterBackfill()).toEqual([
      { runId: last, session: 'session_1', amount: 0.5 },
    ]);
  });
});
