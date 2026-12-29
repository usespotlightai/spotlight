import type {
  InboxAnnouncement,
  InboxSighting,
} from '@notifications/domain/value-objects/inbox-sighting.vo';

// A ledger as its last count left it.
interface CountedLedger {
  readonly sightedAt: Date | null;
  readonly sightedFrom: number | null;
  readonly version: number;
}

// What a ledger goes by after a server of the last version counted it. Such a server notes neither the version it began from,
// nor when an item asked, nor what somebody had opened. Once no such server runs, this can go, with last-version-rows.ts.
export const LastVersionCounts = {
  // When it stored a count with a later time since this one began, nobody knows which of the two read last, so the inboxes are
  // counted once more.
  mayHaveReadLater(
    ledger: CountedLedger,
    count: { readonly readFrom: number; readonly readAt: Date },
  ): boolean {
    return (
      ledger.sightedFrom === null &&
      ledger.sightedAt !== null &&
      count.readFrom < ledger.version &&
      count.readAt <= ledger.sightedAt
    );
  },

  // It noted when the item last moved, so only a later time is news. Nothing is as long as the item has not moved since: a
  // clock behind that of the failure may have written the last note. A server that also noted when the item asked has told of
  // that question, and of no other.
  hasAskedSince(now: InboxSighting, last: InboxAnnouncement): boolean {
    const noted = Math.max(
      now.movedAt.getTime(),
      last.askedAt === null ? 0 : now.askedAt.getTime(),
    );

    return (
      (noted !== last.movedAt.getTime() &&
        now.toldAt.getTime() > last.movedAt.getTime()) ||
      (last.askedAt !== null &&
        now.askedAt.getTime() !== last.askedAt.getTime())
    );
  },

  // It forgets a question that somebody has opened, so of one that was opened before its count nobody knows whether it was
  // announced. One that was opened later, it would have noted.
  mayHaveForgotten(item: InboxSighting, ledger: CountedLedger): boolean {
    return (
      ledger.sightedFrom === null &&
      ledger.sightedAt !== null &&
      item.opened &&
      (item.openedAt === null || item.openedAt <= ledger.sightedAt)
    );
  },
};
