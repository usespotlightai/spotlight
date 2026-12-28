import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { sql } from 'drizzle-orm';

import { eventually } from './eventually';

type Transaction = Parameters<Parameters<DrizzleDatabase['transaction']>[0]>[0];

// Acts while another writer has changed the same row and has yet to commit. It commits once such a statement of whoever acts waits for it, so that they read the row before the change and write it after. Fails when they never waited, as nothing raced then.
export const writtenMeanwhile = async <T>(
  db: DrizzleDatabase,
  write: (tx: Transaction) => Promise<unknown>,
  waiting: string,
  act: () => Promise<T>,
): Promise<T> => {
  let commit = (): void => undefined;
  const committing = new Promise<void>((resolve) => {
    commit = resolve;
  });
  let writing: Promise<void> = Promise.resolve();
  const pid = await new Promise<number>((resolve, reject) => {
    writing = db.transaction(async (tx) => {
      await write(tx);

      const { rows } = await tx.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid`,
      );

      resolve(present(rows[0]).pid);
      await committing;
    });
    writing.catch(reject);
  });
  const acting = act();
  // Seen by whoever awaits it below.
  acting.catch(() => undefined);

  try {
    await eventually(async () => {
      const { rows } = await db.execute(
        sql`select 1 from pg_stat_activity
            where ${pid}::int = any(pg_blocking_pids(pid)) and query ilike ${waiting}`,
      );

      return rows.length > 0;
    });
  } finally {
    commit();
    await writing;
  }

  return acting;
};
