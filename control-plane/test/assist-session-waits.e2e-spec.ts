import { randomUUID } from 'node:crypto';

import { DrizzleAssistSessionReader } from '@assist/infrastructure/persistence/drizzle/readers/assist-session.reader';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

const JUDGING = 'replays.change-judge';

let database: TestDatabase;
let reader: DrizzleAssistSessionReader;

const sessionOf = async (
  key: string,
  given: Partial<typeof schema.assistSession.$inferInsert> = {},
): Promise<string> => {
  const runId = randomUUID();

  await database.db.insert(schema.assistSession).values({
    id: randomUUID(),
    workspaceId: 'ws_1',
    purpose: JUDGING,
    key,
    basedOnRunId: 'run_judged',
    runId,
    resultSchema: {},
    status: 'running',
    model: 'claude-code/opus',
    orderedAt: new Date(),
    ...given,
  });

  return runId;
};

beforeAll(async () => {
  database = await openDatabase('assist_session_waits');
  reader = new DrizzleAssistSessionReader(database.db);
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the runs of unsettled assist sessions', () => {
  it('finds the runs of the unsettled sessions ordered under these keys, not of others based on the same run', async () => {
    const running = await sessionOf('running');
    const ordered = await sessionOf('ordered', {
      status: 'ordered',
      model: null,
    });

    await sessionOf('submitted', { status: 'submitted', result: {} });
    await sessionOf('failed', {
      status: 'failed',
      model: null,
      failure: 'no-result',
    });
    await sessionOf('running', { workspaceId: 'ws_2' });
    await sessionOf('running', { purpose: 'replays.side-by-side-judge' });
    await sessionOf('of-another-judge');

    const found = await reader.unsettledRunsOf({
      workspaceId: 'ws_1',
      purpose: JUDGING,
      keys: ['running', 'ordered', 'submitted', 'failed'],
    });

    expect([...found].sort()).toEqual([running, ordered].sort());
  });
});
