import { itemAt } from '@shared-kernel/domain/item-at';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

export interface Cursor {
  readonly key: string;
  readonly id: string;
}

const SORTABLE_TIME = 'YYYY-MM-DD"T"HH24:MI:SS.US';

export const sortableTime = (column: SQLWrapper): SQL<string> =>
  sql<string>`to_char(${column} at time zone 'UTC', ${SORTABLE_TIME})`;

export const sortableTimeOf = (at: Date): string =>
  `${at.toISOString().slice(0, 23)}000`;

export const isSortableTime = (key: string): boolean =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/.test(key);

export const encodeCursor = (cursor: Cursor): string =>
  Buffer.from(JSON.stringify([cursor.key, cursor.id])).toString('base64url');

export const decodeCursor = (raw: string): Cursor | null => {
  try {
    const parts: unknown = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    );

    return Array.isArray(parts) &&
      parts.length === 2 &&
      typeof parts[0] === 'string' &&
      typeof parts[1] === 'string'
      ? { key: parts[0], id: parts[1] }
      : null;
  } catch {
    return null;
  }
};

export const pageOf = <T>(
  rows: readonly T[],
  limit: number,
  cursorOf: (row: T) => Cursor,
): { items: readonly T[]; next: string | null } => {
  const items = rows.slice(0, limit);
  const last = itemAt(items, items.length - 1);

  return {
    items,
    next:
      rows.length > limit && last !== undefined
        ? encodeCursor(cursorOf(last))
        : null,
  };
};

export const olderThan = (
  time: SQLWrapper,
  id: SQLWrapper,
  cursor: Cursor,
): SQL =>
  sql`(${time}, ${id}) < (${cursor.key}::timestamp at time zone 'UTC', ${cursor.id})`;

export const newerThan = (
  time: SQLWrapper,
  id: SQLWrapper,
  cursor: Cursor,
): SQL =>
  sql`(${time}, ${id}) > (${cursor.key}::timestamp at time zone 'UTC', ${cursor.id})`;

const notNewerThan = (
  time: SQLWrapper,
  cursor: { readonly key: string },
): SQL => sql`${time} <= ${cursor.key}::timestamp at time zone 'UTC'`;

// The same order in every database, whatever language it sorts by, and the one in which JavaScript compares ids.
export const plainOrder = (id: SQLWrapper): SQL => sql`${id} collate "C"`;

// For a list that puts rows of several kinds together, the newest first and within one instant by `kind:id`: the rows of
// one kind that come after the cursor. A cursor without an id stands before everything of its instant.
export const olderInKind = (
  kind: string,
  time: SQLWrapper,
  id: SQLWrapper,
  cursor: Cursor,
): SQL => {
  const own = `${kind}:`;

  if (cursor.id.startsWith(own)) {
    return olderThan(time, plainOrder(id), {
      key: cursor.key,
      id: cursor.id.slice(own.length),
    });
  }

  return cursor.id === '' || own < cursor.id
    ? notNewerThan(time, cursor)
    : sql`${time} < ${cursor.key}::timestamp at time zone 'UTC'`;
};

export const after = (key: SQLWrapper, id: SQLWrapper, cursor: Cursor): SQL =>
  sql`(${key}, ${id}) > (${cursor.key}, ${cursor.id})`;
