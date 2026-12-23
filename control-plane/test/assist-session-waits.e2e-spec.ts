import { randomUUID } from 'node:crypto';

import { DrizzleAssistSessionReader } from '@assist/infrastructure/persistence/drizzle/readers/assist-session.reader';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

const JUDGING = 'replays.change-judge';

let database: TestDatabase;
let reader: DrizzleAssistSessionReader;

const sessionOf = async (
  basedOnRunId: string,
  given: Partial<typeof schema.assistSession.$inferInsert> = {},
): Promise<string> => {
  const runId = randomUUID();

  await database.db.insert(schema.assistSession).values({
    id: randomUUID(),
    workspaceId: 'ws_1',
    purpose: JUDGING,
    key: randomUUID(),
    basedOnRunId,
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

describe('the runs of open assist sessions', () => {
  it('finds the runs of the unsettled sessions of that workspace and purpose that are based on the runs', async () => {
    const judged = randomUUID();
    const running = await sessionOf(judged);
    const ordered = await sessionOf(judged, { status: 'ordered', model: null });

    await sessionOf(judged, { status: 'submitted', result: {} });
    await sessionOf(judged, {
      status: 'failed',
      model: null,
      failure: 'no-result',
    });
    await sessionOf(judged, { workspaceId: 'ws_2' });
    await sessionOf(judged, { purpose: 'replays.side-by-side-judge' });
    await sessionOf(randomUUID());

    const found = await reader.openRunsOf({
      workspaceId: 'ws_1',
      purpose: JUDGING,
      basedOnRuns: [judged],
    });

    expect([...found].sort()).toEqual([running, ordered].sort());
  });
});
