import {
  announcementKey,
  type InboxAnnouncement,
} from '@notifications/domain/value-objects/inbox-sighting.vo';
import type {
  arrivalLedger,
  InboxAnnouncementRow,
} from '@notifications/infrastructure/persistence/drizzle/schemas/arrival-ledger.schema';

// How a row of a ledger is kept while servers of the last version read and write it too. Such a server knows of an announcement
// only the person, the item and askedAt, for which it takes the time the item last moved, and drops the rest when it writes.
// A server of the version between knows lastAskedAt too, and drops only lastToldAt.
type Row = typeof arrivalLedger.$inferSelect;

const latestOf = (first: Date, ...times: (Date | null)[]): Date =>
  times.reduce<Date>(
    (last, each) => (each && each > last ? each : last),
    first,
  );

const toAnnouncement = (
  row: InboxAnnouncementRow,
  opened: boolean,
): InboxAnnouncement => ({
  person: row.person,
  itemId: row.itemId,
  askedAt: row.lastAskedAt === undefined ? null : new Date(row.lastAskedAt),
  toldAt: row.lastToldAt === undefined ? null : new Date(row.lastToldAt),
  movedAt: new Date(row.askedAt),
  opened,
});

const toAnnouncementRow = (each: InboxAnnouncement): InboxAnnouncementRow => ({
  person: each.person,
  itemId: each.itemId,
  // The last note may be of a server whose clock is behind.
  askedAt: latestOf(each.movedAt, each.askedAt, each.toldAt).toISOString(),
  ...(each.askedAt === null ? {} : { lastAskedAt: each.askedAt.toISOString() }),
  ...(each.toldAt === null ? {} : { lastToldAt: each.toldAt.toISOString() }),
});

// It leaves the opened ones as they were, so what it announced since comes first.
export const announcedIn = (
  row: Pick<Row, 'announced' | 'announcedOpened'>,
): readonly InboxAnnouncement[] => {
  const unopened = row.announced.map((each) => toAnnouncement(each, false));
  const known = new Set(
    unopened.map((each) => announcementKey(each.person, each.itemId)),
  );

  return [
    ...unopened,
    ...(row.announcedOpened ?? [])
      .filter((each) => !known.has(announcementKey(each.person, each.itemId)))
      .map((each) => toAnnouncement(each, true)),
  ];
};

export const announcedColumnsOf = (
  announced: readonly InboxAnnouncement[],
): Pick<Row, 'announced' | 'announcedOpened'> => ({
  announced: announced
    .filter((each) => !each.opened)
    .map((each) => toAnnouncementRow(each)),
  announcedOpened: announced
    .filter((each) => each.opened)
    .map((each) => toAnnouncementRow(each)),
});

// It moves sighted_at alone, so the version counts only for the time it was stored with.
export const sightedFromIn = (
  row: Pick<Row, 'sightedAt' | 'sightedFrom' | 'sightedFromAt'>,
): number | null =>
  row.sightedFromAt?.getTime() === row.sightedAt?.getTime()
    ? row.sightedFrom
    : null;

export const sightedColumnsOf = (sighted: {
  readonly sightedAt: Date | null;
  readonly sightedFrom: number | null;
}): Pick<Row, 'sightedAt' | 'sightedFrom' | 'sightedFromAt'> => ({
  sightedAt: sighted.sightedAt,
  sightedFrom: sighted.sightedFrom,
  sightedFromAt: sighted.sightedFrom === null ? null : sighted.sightedAt,
});
