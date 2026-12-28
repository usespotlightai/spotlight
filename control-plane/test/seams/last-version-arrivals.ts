// How a server of the version before counts the inboxes: its rules as they were, on the columns that it knows.
//
// It takes the time an item last moved for the time it asked, tells only of what nobody has opened, compares clocks, and drops what it does
// not know of an announcement when it writes the row. This can go once no such server runs.
import { ItemArrived } from '@notifications/domain/events/item-arrived.event';
import type { arrivalLedger } from '@notifications/infrastructure/persistence/drizzle/schemas/arrival-ledger.schema';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { MemberInbox } from '@work/application/ports/member-inboxes.port';

export type LedgerRow = typeof arrivalLedger.$inferSelect;

const FRESH_FOR_MS = 10 * 60_000;

const asItKnows = (row: LedgerRow): LedgerRow['announced'] =>
  row.announced.map(({ person, itemId, askedAt }) => ({
    person,
    itemId,
    askedAt,
  }));

export const requestedByLastVersion = (
  row: LedgerRow,
  at: Date,
): LedgerRow => ({
  ...row,
  announced: asItKnows(row),
  recountRequestedAt: at,
  version: row.version + 1,
});

export const countedByLastVersion = (
  row: LedgerRow,
  inboxes: readonly MemberInbox[],
  readAt: Date,
): { readonly row: LedgerRow; readonly told: readonly ItemArrived[] } => {
  // A count that read the inboxes no later than the last one, by the clocks of their servers, is not taken.
  if (row.sightedAt && readAt <= row.sightedAt) {
    return {
      row: {
        ...row,
        announced: asItKnows(row),
        recountRequestedAt: null,
        jobAttempts: 0,
        jobDueAt: null,
        waitingSince: null,
        version: row.version + 2,
      },
      told: [],
    };
  }

  const watched = new Set(row.watching);
  const before = new Map(
    row.announced.map((each) => [
      `${each.person}/${each.itemId}`,
      new Date(each.askedAt),
    ]),
  );
  const unread = inboxes.flatMap(({ personId, items }) =>
    items
      .filter((item) => item.unread)
      .map((item) => ({ personId, item, askedAt: item.movedAt })),
  );
  const arrivals = unread.filter(({ personId, item, askedAt }) => {
    const last = before.get(`${personId}/${item.id}`);

    return last === undefined
      ? watched.has(`${personId}/${item.teamId ?? '*'}`) ||
          readAt.getTime() - askedAt.getTime() <= FRESH_FOR_MS
      : askedAt > last;
  });

  return {
    row: {
      ...row,
      watching: inboxes.flatMap(({ personId, teamsSeen, isAdmin }) => [
        ...teamsSeen.map((team) => `${personId}/${team}`),
        ...(isAdmin ? [`${personId}/*`] : []),
      ]),
      announced: unread.map(({ personId, item, askedAt }) => ({
        person: personId,
        itemId: item.id,
        askedAt: askedAt.toISOString(),
      })),
      sightedAt: readAt,
      recountRequestedAt: null,
      jobAttempts: 0,
      jobDueAt: null,
      waitingSince: null,
      // It stored the lease of its count first.
      version: row.version + 2,
    },
    told: arrivals.map(
      ({ personId, item, askedAt }) =>
        new ItemArrived(
          WorkspaceId.of(row.workspaceId),
          item.teamId === null ? null : TeamId.of(item.teamId),
          UserId.of(personId),
          item.id,
          item.kind,
          item.title,
          item.summary,
          askedAt,
        ),
    ),
  };
};
