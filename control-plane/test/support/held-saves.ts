import type { INestApplication } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import type { Env } from '@platform/config/env.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { eventually } from './eventually';
import * as schema from './schema';

const signal = () => {
  let give = (): void => undefined;
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });

  return { give: () => give(), given };
};

// A save of the replay that stays open until it is told to end.
const heldSave = (db: DrizzleDatabase, replayId: string) => {
  const connected = signal();
  const saved = signal();
  const ending = signal();
  let pid = 0;
  const settled = db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`,
    );

    pid = present(rows[0]).pid;
    connected.give();
    await tx
      .update(schema.replay)
      .set({ version: sql`${schema.replay.version} + 1` })
      .where(eq(schema.replay.id, replayId));
    saved.give();
    await ending.given;
  });

  return {
    saved: () => Promise.race([saved.given, settled]),
    waits: async () => {
      await Promise.race([connected.given, settled]);
      await eventually(async () => {
        const { rows } = await db.execute<{ waits: boolean }>(
          sql`select cardinality(pg_blocking_pids(${pid})) > 0 as waits`,
        );

        return rows[0]?.waits;
      });
    },
    end: async () => {
      ending.give();
      await settled;
    },
  };
};

// Connections of their own: a held save takes none of the app's.
const onOwnConnections = async <T>(
  app: INestApplication,
  act: (db: DrizzleDatabase) => Promise<T>,
): Promise<T> => {
  const pool = new Pool({
    connectionString: app.get<Env>(ENV).DATABASE_URL,
  });

  try {
    return await act(drizzle({ client: pool }));
  } finally {
    await pool.end();
  }
};

// How many of this database's connections wait for another's lock while they run such a statement.
const waitingForALock = async (
  db: DrizzleDatabase,
  statement = '%',
): Promise<number> => {
  const { rows } = await db.execute<{ waiting: number }>(
    sql`select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0
          and query ilike ${statement}`,
  );

  return rows[0]?.waiting ?? 0;
};

// Acts while saves of the replay follow each other without a gap, as they do while its runs start: the next one waits before the one in progress ends, so whoever only reads the replay is always too late to save it.
export const whileSaved = <T>(
  app: INestApplication,
  replayId: string,
  act: () => Promise<T>,
): Promise<T> =>
  onOwnConnections(app, async (db) => {
    const progress = { acted: false };
    let current = heldSave(db, replayId);

    await current.saved();

    const acting = act().finally(() => {
      progress.acted = true;
    });
    // Seen by whoever awaits it below.
    acting.catch(() => undefined);

    try {
      while (!progress.acted) {
        await eventually(
          async () => progress.acted || (await waitingForALock(db)) > 0,
        );

        const ending = current;

        current = heldSave(db, replayId);
        try {
          await current.waits();
        } finally {
          await ending.end();
        }
        await current.saved();
      }
    } finally {
      await current.end();
    }

    return acting;
  });

// Acts while another check of the same pull request is being written, as a request that holds the replay set writes it. It is kept once whoever acts has come to that set and waits for it, or has ended before.
export const whileACheckIsWritten = <T>(
  app: INestApplication,
  written: typeof schema.replayCheck.$inferInsert,
  act: (comesToTheSet: () => void) => Promise<T>,
): Promise<T> =>
  onOwnConnections(app, async (db) => {
    const inserted = signal();
    const ending = signal();
    const writing = db.transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from ${schema.replaySet} where ${schema.replaySet.id} = ${written.setId} for update`,
      );
      await tx.insert(schema.replayCheck).values(written);
      inserted.give();
      await ending.given;
    });

    await Promise.race([inserted.given, writing]);

    let ended = false;
    let came = false;
    const acting = act(() => {
      came = true;
    }).finally(() => {
      ended = true;
    });
    acting.catch(() => undefined);

    try {
      await eventually(
        async () =>
          ended ||
          (came &&
            (await waitingForALock(db, '%"replay_set"%for update%')) > 0),
      );
    } finally {
      ending.give();
      await writing;
    }

    return acting;
  });

const STOP = '%from "replay"%for no key update%';
const START = '%from "replay_check"%for update%';

// Acts while one save of the replay is in progress, which ends once so many stops wait to lock a replay and so many starts wait to lock a check. Whoever acts can wait for its stops to wait first.
export const duringASave = <T>(
  app: INestApplication,
  replayId: string,
  waiting: { readonly stops: number; readonly starts?: number },
  act: (stopsWait: () => Promise<unknown>) => Promise<T>,
): Promise<T> =>
  onOwnConnections(app, async (db) => {
    const save = heldSave(db, replayId);
    const waits = (statement: string, count: number) =>
      eventually(async () => (await waitingForALock(db, statement)) >= count);
    const stopsWait = () => waits(STOP, waiting.stops);

    await save.saved();

    const acting = act(stopsWait);
    acting.catch(() => undefined);

    try {
      await stopsWait();
      await waits(START, waiting.starts ?? 0);
    } finally {
      await save.end();
    }

    return acting;
  });
