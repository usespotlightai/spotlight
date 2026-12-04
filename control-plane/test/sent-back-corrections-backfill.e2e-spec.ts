import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const BACKFILL = join(
  __dirname,
  '..',
  'drizzle',
  '20261204133314_dop_31_sent_back_corrections.sql',
);

const DAY_MS = 24 * 60 * 60 * 1000;
const REASON = 'RUNBOOK still describes the old endpoint, update it';

let database: TestDatabase;

const run = async (statement: string): Promise<void> => {
  await database.db.execute(sql.raw(statement));
};

const backfilled = async (): Promise<void> => {
  await run(await readFile(BACKFILL, 'utf8'));
};

const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

// A task at Implementation, after a run at Code Review, that a person moved back at `at`.
const sentBack = async (input: {
  id: string;
  at: string;
  why: string | null;
  action?: string;
  grouped?: boolean;
  who?: string;
}): Promise<void> => {
  const who = input.who ?? 'user_ada';
  const { id, at } = input;
  const move = JSON.stringify({
    to: 'station_build',
    by: 'person',
    who,
    why: input.why,
  });

  await run(`
    INSERT INTO "task" ("id", "workspace_id", "station_id", "title", "branch", "opened_from")
    VALUES ('${id}', 'ws_dop31', 'station_build', 'Move the endpoint', 'feat/${id}', 'person')`);
  await run(`
    INSERT INTO "dispatch" ("id", "workspace_id", "team_id", "kind", "task_id", "task_revision", "station_id", "ordered_at", "enqueued")
    VALUES ('run_${id}', 'ws_dop31', 'team_dop31', 'task', '${id}', 0, 'station_review', '${at}'::timestamptz - interval '1 hour', true)`);
  await run(`
    INSERT INTO "task_note" ("task_id", "position", "station_id", "body", "at", "voice", "kind", "move")
    VALUES ('${id}', 0, 'station_review', 'Moved to Build.', '${at}', 'station', 'passed', '${move}'::jsonb)`);
  await run(`
    INSERT INTO "task_action" ("task_id", "workspace_id", "actions")
    VALUES ('${id}', 'ws_dop31', '${JSON.stringify([
      { at, by: who, kind: input.action ?? 'sent-back' },
    ])}'::jsonb)`);

  if (input.grouped) {
    await run(`
      INSERT INTO "task_grouping" ("task_id", "workspace_id", "team_id", "line_id", "round", "pending")
      VALUES ('${id}', 'ws_dop31', 'team_dop31', 'line_dop31', 1, false)`);
  }
};

const correctionsOf = async (taskId: string) =>
  (
    await database.db.execute<{
      source: string;
      key: string;
      text: string;
      author_id: string;
      run_id: string;
      station_id: string;
    }>(
      sql.raw(
        `SELECT "source", "key", "text", "author_id", "run_id", "station_id" FROM "correction" WHERE "task_id" = '${taskId}'`,
      ),
    )
  ).rows;

beforeAll(async () => {
  database = await openDatabase('sent_back_corrections_backfill');

  await run(`
    INSERT INTO "user" ("id", "name", "email") VALUES
      ('user_ada', 'Ada', 'ada@example.com'),
      ('user_gone', 'Gone', 'gone@example.com')`);
  await run(`
    INSERT INTO "workspace" ("id", "name", "slug") VALUES ('ws_dop31', 'DOP-31', 'dop-31')`);
  await run(`
    INSERT INTO "workspace_member" ("workspace_id", "user_id", "role") VALUES ('ws_dop31', 'user_ada', 'member')`);

  await run(`
    INSERT INTO "work_station" (
      "station_id", "workspace_id", "team_id", "line_id", "line_key", "line_name",
      "key", "name", "kind", "color", "position"
    ) VALUES
      ('station_build', 'ws_dop31', 'team_dop31', 'line_dop31', 'delivery', 'Delivery', 'build', 'Build', 'work', 'blue', 1),
      ('station_review', 'ws_dop31', 'team_dop31', 'line_dop31', 'delivery', 'Delivery', 'review', 'Review', 'work', 'blue', 2)`);

  await sentBack({
    id: 'task_recent',
    at: ago(DAY_MS),
    why: ` ${REASON} `,
    grouped: true,
  });
  await sentBack({ id: 'task_old', at: ago(31 * DAY_MS), why: REASON });
  await sentBack({ id: 'task_no_reason', at: ago(DAY_MS), why: null });
  await sentBack({
    id: 'task_started',
    at: ago(DAY_MS),
    why: REASON,
    action: 'started',
  });
  await sentBack({
    id: 'task_outsider',
    at: ago(DAY_MS),
    why: REASON,
    who: 'user_gone',
  });

  await backfilled();
  await backfilled();
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the backfill of send-backs whose reason was never recorded (DOP-31)', () => {
  it('records the reason of a send-back in the last 30 days once, on the run before it, as said by the person', async () => {
    expect(await correctionsOf('task_recent')).toEqual([
      {
        source: 'sent-back',
        key: 'note:0',
        text: REASON,
        author_id: 'user_ada',
        run_id: 'run_task_recent',
        station_id: 'station_review',
      },
    ]);
  });

  it('groups the corrections of a decided task again', async () => {
    const { rows } = await database.db.execute<{
      round: number;
      pending: boolean;
    }>(
      sql.raw(
        `SELECT "round", "pending" FROM "task_grouping" WHERE "task_id" = 'task_recent'`,
      ),
    );

    expect(rows).toEqual([{ round: 2, pending: true }]);
  });

  it('leaves older send-backs, moves without a reason, moves that sent nothing back, and people outside the workspace', async () => {
    for (const taskId of [
      'task_old',
      'task_no_reason',
      'task_started',
      'task_outsider',
    ]) {
      expect(await correctionsOf(taskId)).toEqual([]);
    }
  });
});
