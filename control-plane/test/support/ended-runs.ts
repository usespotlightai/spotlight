import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { inArray } from 'drizzle-orm';

import * as schema from './schema';

type RunRow = typeof schema.run.$inferInsert;

type Writer = Pick<DrizzleDatabase, 'insert'>;

const noteRunsEnded = async (
  db: Writer,
  ended: readonly { readonly runId: string; readonly endedAt: Date }[],
): Promise<void> => {
  if (ended.length === 0) {
    return;
  }

  await db
    .insert(schema.runUsageDue)
    .values(ended.map(({ runId, endedAt }) => ({ runId, notedAt: endedAt })))
    .onConflictDoNothing();
};

export const insertRuns = async (
  db: Writer,
  rows: RunRow | readonly RunRow[],
): Promise<void> => {
  const all: readonly RunRow[] = Array.isArray(rows) ? rows : [rows];

  await db.insert(schema.run).values([...all]);
  await noteRunsEnded(
    db,
    all.flatMap((each) =>
      each.endedAt && each.id
        ? [{ runId: each.id, endedAt: each.endedAt }]
        : [],
    ),
  );
};

export const noteEndedRunsOf = async (
  db: Pick<DrizzleDatabase, 'insert' | 'select'>,
  runIds: readonly string[],
): Promise<void> => {
  if (runIds.length === 0) {
    return;
  }

  const ended = await db
    .select({ runId: schema.run.id, endedAt: schema.run.endedAt })
    .from(schema.run)
    .where(inArray(schema.run.id, [...runIds]));

  await noteRunsEnded(
    db,
    ended.flatMap(({ runId, endedAt }) =>
      endedAt ? [{ runId, endedAt }] : [],
    ),
  );
};
