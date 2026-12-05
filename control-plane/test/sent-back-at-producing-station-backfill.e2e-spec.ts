import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const BACKFILL = join(
  __dirname,
  '..',
  'drizzle',
  '20261205212756_dop_70_sent_back_at_producing_station.sql',
);

const HOUR_MS = 60 * 60 * 1000;
const REASON = 'RUNBOOK still describes the old endpoint, update it';
const AT = new Date(Date.now() - 24 * HOUR_MS);

let database: TestDatabase;

const run = async (statement: string): Promise<void> => {
  await database.db.execute(sql.raw(statement));
};

const at = (offsetMs: number): string =>
  new Date(AT.getTime() + offsetMs).toISOString();

const ranAt = async (
  taskId: string,
  runId: string,
  stationId: string,
  offsetMs: number,
): Promise<void> => {
  await run(`
    INSERT INTO "dispatch" ("id", "workspace_id", "team_id", "kind", "task_id", "task_revision", "station_id", "ordered_at", "enqueued")
    VALUES ('${runId}', 'ws_dop70', 'team_dop70', 'task', '${taskId}', 0, '${stationId}', '${at(offsetMs)}', true)`);
};

const noted = async (
  taskId: string,
  position: number,
  note: {
    stationId: string;
    offsetMs: number;
    voice: 'person' | 'station';
    kind: 'message' | 'passed';
    move?: { to: string; by: string; why: string | null };
    runId?: string;
  },
): Promise<void> => {
  const move = note.move
    ? `'${JSON.stringify({ ...note.move, who: note.move.by === 'person' ? 'user_ada' : null })}'::jsonb`
    : 'NULL';

  await run(`
    INSERT INTO "task_note" ("task_id", "position", "station_id", "body", "at", "voice", "author_id", "kind", "move", "run_id")
    VALUES ('${taskId}', ${position}, '${note.stationId}', '${REASON}', '${at(note.offsetMs)}', '${note.voice}',
      ${note.voice === 'person' ? `'user_ada'` : 'NULL'}, '${note.kind}', ${move}, ${note.runId === undefined ? 'NULL' : `'${note.runId}'`})`);
};

// A task built at Build, then reviewed at Review, whose send-back was recorded on the review run.
const reviewed = async (taskId: string): Promise<void> => {
  await run(`
    INSERT INTO "task" ("id", "workspace_id", "station_id", "title", "branch", "opened_from")
    VALUES ('${taskId}', 'ws_dop70', 'station_build', 'Move the endpoint', 'feat/${taskId}', 'person')`);
  await ranAt(taskId, `build_${taskId}`, 'station_build', -3 * HOUR_MS);
  await ranAt(taskId, `review_${taskId}`, 'station_review', -2 * HOUR_MS);
  await run(`
    INSERT INTO "correction" ("id", "workspace_id", "team_id", "line_id", "station_id", "task_id", "run_id", "source", "key", "text", "note_position", "author_id", "at")
    VALUES ('correction_${taskId}', 'ws_dop70', 'team_dop70', 'line_dop70', 'station_review', '${taskId}', 'review_${taskId}',
      'sent-back', 'note:0', '${REASON}', 0, 'user_ada', '${at(0)}')`);
};

const movedBackTo = async (taskId: string, to: string): Promise<void> => {
  await reviewed(taskId);
  await noted(taskId, 0, {
    stationId: 'station_review',
    offsetMs: 0,
    voice: 'station',
    kind: 'passed',
    move: { to, by: 'person', why: REASON },
  });
};

// Words said at Review, which ordered a Review run that passed the task on to `to`.
const saidAtReview = async (taskId: string, to: string): Promise<void> => {
  await reviewed(taskId);
  await noted(taskId, 0, {
    stationId: 'station_review',
    offsetMs: 0,
    voice: 'person',
    kind: 'message',
  });
  await ranAt(taskId, `relay_${taskId}`, 'station_review', 1_000);
  await noted(taskId, 1, {
    stationId: 'station_review',
    offsetMs: 60_000,
    voice: 'station',
    kind: 'passed',
    move: { to, by: 'run', why: null },
    runId: `relay_${taskId}`,
  });
};

const attributionOf = async (taskId: string) =>
  (
    await database.db.execute<{
      run_id: string;
      station_id: string;
      queued: boolean;
    }>(
      sql.raw(`
        SELECT c."run_id", c."station_id", u."correction_id" IS NOT NULL AS "queued"
        FROM "correction" c LEFT JOIN "unattributed_correction" u ON u."correction_id" = c."id"
        WHERE c."task_id" = '${taskId}'`),
    )
  ).rows;

beforeAll(async () => {
  database = await openDatabase('sent_back_at_producing_station_backfill');

  await run(`
    INSERT INTO "user" ("id", "name", "email") VALUES ('user_ada', 'Ada', 'ada@example.com')`);
  await run(`
    INSERT INTO "workspace" ("id", "name", "slug") VALUES ('ws_dop70', 'DOP-70', 'dop-70')`);
  await run(`
    INSERT INTO "work_station" (
      "station_id", "workspace_id", "team_id", "line_id", "line_key", "line_name",
      "key", "name", "kind", "color", "position"
    ) VALUES
      ('station_spec', 'ws_dop70', 'team_dop70', 'line_dop70', 'delivery', 'Delivery', 'spec', 'Spec', 'work', 'blue', 0),
      ('station_build', 'ws_dop70', 'team_dop70', 'line_dop70', 'delivery', 'Delivery', 'build', 'Build', 'work', 'blue', 1),
      ('station_review', 'ws_dop70', 'team_dop70', 'line_dop70', 'delivery', 'Delivery', 'review', 'Review', 'work', 'blue', 2),
      ('station_done', 'ws_dop70', 'team_dop70', 'line_dop70', 'delivery', 'Delivery', 'done', 'Done', 'completed', 'blue', 3)`);

  await movedBackTo('task_moved', 'station_build');
  await movedBackTo('task_moved_to_unrun', 'station_spec');
  await saidAtReview('task_said', 'station_build');
  await saidAtReview('task_said_forward', 'station_done');

  await run(await readFile(BACKFILL, 'utf8'));
  await run(await readFile(BACKFILL, 'utf8'));
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the backfill of send-backs given to the reviewing station (DOP-70)', () => {
  it('gives a move back to the last run of the station it went to, and queues its patterns to follow', async () => {
    expect(await attributionOf('task_moved')).toEqual([
      {
        run_id: 'build_task_moved',
        station_id: 'station_build',
        queued: true,
      },
    ]);
  });

  it('gives words a review run passed back to the run of the station it passed them to', async () => {
    expect(await attributionOf('task_said')).toEqual([
      { run_id: 'build_task_said', station_id: 'station_build', queued: true },
    ]);
  });

  it('leaves a send-back to a station that never ran, and words passed forward', async () => {
    for (const taskId of ['task_moved_to_unrun', 'task_said_forward']) {
      expect(await attributionOf(taskId)).toEqual([
        {
          run_id: `review_${taskId}`,
          station_id: 'station_review',
          queued: false,
        },
      ]);
    }
  });
});
