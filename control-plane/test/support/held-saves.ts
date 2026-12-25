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

// Acts while one save of the replay is in progress, which ends once so many wait to lock a replay for a stop.
export const duringASave = <T>(
  app: INestApplication,
  replayId: string,
  waiting: number,
  act: () => Promise<T>,
): Promise<T> =>
  onOwnConnections(app, async (db) => {
    const save = heldSave(db, replayId);

    await save.saved();

    const acting = act();
    acting.catch(() => undefined);

    try {
      await eventually(
        async () =>
          (await waitingForALock(db, '%from "replay"%for no key update%')) >=
          waiting,
      );
    } finally {
      await save.end();
    }

    return acting;
  });
