import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { DrizzleStationAsks } from '@work/infrastructure/persistence/drizzle/readers/station-asks.reader';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';
import { insertStations } from './support/stations';

let database: TestDatabase;
let db: DrizzleDatabase;
let asks: DrizzleStationAsks;

beforeAll(async () => {
  database = await openDatabase('station_asks_reader');
  db = database.db;
  asks = new DrizzleStationAsks(new DrizzleContext(db));
}, 60_000);

afterAll(async () => {
  await database.close();
});

const at = (minute: number): Date =>
  new Date(`2027-01-14T20:${String(minute).padStart(2, '0')}:00.000Z`);

type NoteRow = typeof schema.taskNote.$inferInsert;

const line = async () => {
  const lineId = randomUUID();
  const implementation = randomUUID();
  const review = randomUUID();

  await db.insert(schema.line).values({
    id: lineId,
    key: `r11-a-${lineId}`,
    workspaceId: 'ws_1',
    teamId: 'team_1',
    name: 'R11 A',
  });
  await insertStations(db, [
    {
      id: implementation,
      key: 'implementation',
      workspaceId: 'ws_1',
      lineId,
      name: 'Implementation',
      position: 3,
    },
    {
      id: review,
      key: 'code-review',
      workspaceId: 'ws_1',
      lineId,
      name: 'Code Review',
      position: 4,
    },
  ]);

  return { implementation, review };
};

const taskAt = async (stationId: string) => {
  const taskId = randomUUID();
  let position = 0;

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: 'ws_1',
    stationId,
    title: 'probe: read PROBE_LOG_LEVEL',
  });

  const note = (
    row: Omit<NoteRow, 'taskId' | 'position' | 'station'>,
  ): Promise<unknown> =>
    db.insert(schema.taskNote).values({
      taskId,
      position: position++,
      station: 'Implementation',
      ...row,
    });

  return { taskId, note };
};

const window = { after: at(0), until: at(59), cap: 10 };

describe('the asks of a station', () => {
  // The shape of run c19e2a0b on task 3998c0e5: Implementation asked with --suggest done, a person let it go on, and the same run handed over to Code Review.
  it('reads an ask with the answer right after it and the same run passing the work onward', async () => {
    const { implementation, review } = await line();
    const { taskId, note } = await taskAt(implementation);
    const runId = randomUUID();

    await note({
      stationId: implementation,
      body: 'PROBE_LOG_LEVEL support is complete and approved.',
      at: at(14),
      voice: 'station',
      runId,
      kind: 'asked',
      suggestsClosing: true,
    });
    await note({
      stationId: implementation,
      body: 'Good, finish it; CI and the team review decide the merge.',
      at: at(20),
      voice: 'person',
      kind: 'answered',
    });
    await note({
      stationId: implementation,
      body: 'Handed over to Code Review.',
      at: at(22),
      voice: 'station',
      runId,
      kind: 'passed',
      move: { to: review, by: 'run', who: null, why: null },
    });

    expect(
      await asks.between(
        { workspaceId: 'ws_1', teamId: 'team_1', stationId: implementation },
        window,
      ),
    ).toEqual({
      asks: [
        {
          taskId,
          runId,
          position: 0,
          askedAt: at(14),
          stationPosition: 3,
          suggestsDone: true,
          answer: { position: 1, at: at(20) },
          next: {
            runId,
            kind: 'passed',
            move: { by: 'run', toPosition: 4 },
          },
        },
      ],
      cut: false,
    });
  });

  it('reads an unanswered ask, an ask asked again, and work passed back, and cuts at its cap', async () => {
    const { implementation, review } = await line();
    const unanswered = await taskAt(review);
    const again = await taskAt(review);
    const back = await taskAt(review);
    const runs = [randomUUID(), randomUUID(), randomUUID()];
    const station = { stationId: review, voice: 'station' as const };

    await unanswered.note({
      ...station,
      body: 'Ready to merge?',
      at: at(10),
      runId: runs[0],
      kind: 'asked',
    });
    await again.note({
      ...station,
      body: 'Ready to merge?',
      at: at(11),
      runId: runs[1],
      kind: 'asked',
    });
    await again.note({
      stationId: review,
      body: 'Good, finish it.',
      at: at(12),
      voice: 'person',
      kind: 'answered',
    });
    await again.note({
      ...station,
      body: 'The run asked for someone to look at this.',
      at: at(13),
      runId: runs[1],
      kind: 'asked',
    });
    await back.note({
      ...station,
      body: 'Should Implementation add a test?',
      at: at(14),
      runId: runs[2],
      kind: 'asked',
    });
    await back.note({
      stationId: review,
      body: 'Yes, send it back for a test.',
      at: at(15),
      voice: 'person',
      kind: 'answered',
    });
    await back.note({
      ...station,
      body: 'Sent back for a test.',
      at: at(16),
      runId: runs[2],
      kind: 'passed',
      move: { to: implementation, by: 'run', who: null, why: null },
    });

    const place = { workspaceId: 'ws_1', teamId: 'team_1', stationId: review };
    const read = await asks.between(place, window);

    expect(
      read.asks.map((each) => [
        each.runId,
        each.answer?.position ?? null,
        each.next,
      ]),
    ).toEqual([
      [runs[0], null, null],
      [runs[1], 1, { runId: runs[1], kind: 'asked', move: null }],
      [runs[1], null, null],
      [
        runs[2],
        1,
        {
          runId: runs[2],
          kind: 'passed',
          move: { by: 'run', toPosition: 3 },
        },
      ],
    ]);
    expect(read.cut).toBe(false);
    expect((await asks.between(place, { ...window, cap: 2 })).cut).toBe(true);
    expect(
      (await asks.between({ ...place, workspaceId: 'ws_other' }, window)).asks,
    ).toEqual([]);
  });
});
