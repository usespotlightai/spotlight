import { createHash, randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';

import * as schema from './schema';

interface Placed {
  readonly key: string;
  readonly id: string;
}

export interface SeededMemory {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly name: string;
  readonly body: string;
  readonly line?: Placed;
  readonly station?: Placed;
  readonly repository?: string;
  readonly paths?: readonly string[];
  readonly stoodFrom?: Date;
  readonly source?: { readonly repository: string; readonly path: string };
}

export interface StoredMemory {
  readonly setId: string;
  readonly revisionId: string;
  readonly key: string;
  readonly content: string;
}

const textOf = (memory: SeededMemory): string =>
  memory.repository !== undefined
    ? [
        '---',
        `repository: ${memory.repository}`,
        ...((memory.paths ?? []).length > 0
          ? ['paths:', ...(memory.paths ?? []).map((each) => `  - ${each}`)]
          : []),
        '---',
        memory.body,
        '',
      ].join('\n')
    : `${memory.body}\n`;

const keyed = (
  column: typeof schema.memorySet.lineKey | typeof schema.memorySet.stationKey,
  value?: string,
): SQL | undefined =>
  value === undefined ? isNull(column) : eq(column, value);

/** A memory file that stands in the memory set of its place, as an apply of the team's configuration leaves it. */
export const seedMemory = async (
  db: DrizzleDatabase,
  memory: SeededMemory,
): Promise<StoredMemory> => {
  const at = memory.stoodFrom ?? new Date();
  const found = await db
    .select({ id: schema.memorySet.id })
    .from(schema.memorySet)
    .where(
      and(
        eq(schema.memorySet.teamId, memory.teamId),
        keyed(schema.memorySet.lineKey, memory.line?.key),
        keyed(schema.memorySet.stationKey, memory.station?.key),
      ),
    );
  const setId = found[0]?.id ?? randomUUID();

  if (found.length === 0) {
    await db.insert(schema.memorySet).values({
      id: setId,
      workspaceId: memory.workspaceId,
      teamId: memory.teamId,
      lineKey: memory.line?.key ?? null,
      stationKey: memory.station?.key ?? null,
      lineId: memory.line?.id ?? null,
      stationId: memory.station?.id ?? null,
      sourceRepository: memory.source?.repository ?? null,
      sourcePath: memory.source?.path ?? null,
      writable: memory.source !== undefined,
      appliedAt: at,
    });
  }

  if (found.length > 0) {
    await db
      .update(schema.memorySet)
      .set({ appliedAt: sql`greatest(${schema.memorySet.appliedAt}, ${at})` })
      .where(eq(schema.memorySet.id, setId));
  }

  const content = textOf(memory);
  const revisionId = randomUUID();

  await db.insert(schema.memoryRevision).values({
    id: revisionId,
    workspaceId: memory.workspaceId,
    teamId: memory.teamId,
    setId,
    lineKey: memory.line?.key ?? null,
    stationKey: memory.station?.key ?? null,
    lineId: memory.line?.id ?? null,
    stationId: memory.station?.id ?? null,
    name: memory.name,
    digest: createHash('sha256').update(content).digest('hex'),
    content,
    body: memory.body,
    repository: memory.repository ?? null,
    paths: [...(memory.paths ?? [])],
    stoodFrom: at,
  });

  return {
    setId,
    revisionId,
    key: [memory.line?.key, memory.station?.key, memory.name]
      .filter((each) => each !== undefined)
      .join('/'),
    content,
  };
};
