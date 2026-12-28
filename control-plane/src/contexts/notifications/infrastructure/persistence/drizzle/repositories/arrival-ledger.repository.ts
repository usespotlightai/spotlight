import { Inject, Injectable } from '@nestjs/common';
import { ArrivalLedger } from '@notifications/domain/aggregates/arrival-ledger.aggregate';
import { ArrivalLedgerVersionConflictError } from '@notifications/domain/exceptions/arrival-ledger-version-conflict.error';
import type { ArrivalLedgerRepository } from '@notifications/domain/repositories/arrival-ledger.repository';
import {
  announcementKey,
  type InboxAnnouncement,
} from '@notifications/domain/value-objects/inbox-sighting.vo';
import {
  arrivalLedger,
  type InboxAnnouncementRow,
} from '@notifications/infrastructure/persistence/drizzle/schemas/arrival-ledger.schema';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';

type Row = typeof arrivalLedger.$inferSelect;

const toAnnouncement = (
  row: InboxAnnouncementRow,
  opened: boolean,
): InboxAnnouncement => ({
  person: row.person,
  itemId: row.itemId,
  askedAt: new Date(row.askedAt),
  opened,
});

const toAnnouncementRow = (each: InboxAnnouncement): InboxAnnouncementRow => ({
  person: each.person,
  itemId: each.itemId,
  askedAt: each.askedAt.toISOString(),
});

// A server of the version before leaves the opened ones as they were, so what it announced since comes first.
const announcedIn = (row: Row): readonly InboxAnnouncement[] => {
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

const toLedger = (row: Row): ArrivalLedger =>
  ArrivalLedger.rehydrate({
    workspaceId: WorkspaceId.of(row.workspaceId),
    watching: row.watching,
    announced: announcedIn(row),
    sightedAt: row.sightedAt,
    sightedFrom:
      row.sightedFromAt?.getTime() === row.sightedAt?.getTime()
        ? row.sightedFrom
        : null,
    recount: row.recountRequestedAt
      ? {
          requestedAt: row.recountRequestedAt,
          attempts: row.jobAttempts,
          dueAt: row.jobDueAt,
          waitingSince: row.waitingSince,
        }
      : null,
    version: row.version,
  });

const changing = (ledger: ArrivalLedger) => ({
  watching: [...ledger.watching],
  announced: ledger.announced
    .filter((each) => !each.opened)
    .map(toAnnouncementRow),
  announcedOpened: ledger.announced
    .filter((each) => each.opened)
    .map(toAnnouncementRow),
  sightedAt: ledger.sightedAt,
  sightedFrom: ledger.sightedFrom,
  sightedFromAt: ledger.sightedFrom === null ? null : ledger.sightedAt,
  recountRequestedAt: ledger.recount?.requestedAt ?? null,
  jobAttempts: ledger.recount?.attempts ?? 0,
  jobDueAt: ledger.recount?.dueAt ?? null,
  waitingSince: ledger.recount?.waitingSince ?? null,
});

@Injectable()
export class DrizzleArrivalLedgerRepository implements ArrivalLedgerRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async find(workspaceId: WorkspaceId): Promise<ArrivalLedger | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(arrivalLedger)
        .where(eq(arrivalLedger.workspaceId, workspaceId.value))
        .limit(1),
    );

    return row ? toLedger(row) : null;
  }

  async nextDueJob(now: Date): Promise<ArrivalLedger | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(arrivalLedger)
        .where(
          and(
            isNotNull(arrivalLedger.recountRequestedAt),
            or(
              isNull(arrivalLedger.jobDueAt),
              lte(arrivalLedger.jobDueAt, now),
            ),
          ),
        )
        .orderBy(asc(arrivalLedger.recountRequestedAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? toLedger(row) : null;
  }

  async add(added: ArrivalLedger): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(arrivalLedger)
        .values({
          workspaceId: added.workspaceId.value,
          ...changing(added),
          version: added.version,
        })
        .onConflictDoNothing({ target: arrivalLedger.workspaceId })
        .returning({ workspaceId: arrivalLedger.workspaceId });

      if (written.length === 0) {
        throw new ArrivalLedgerVersionConflictError(added.workspaceId.value);
      }

      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: ArrivalLedger): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(arrivalLedger)
        .set({ ...changing(saved), version: saved.version + 1 })
        .where(
          and(
            eq(arrivalLedger.workspaceId, saved.workspaceId.value),
            eq(arrivalLedger.version, saved.version),
          ),
        )
        .returning({ workspaceId: arrivalLedger.workspaceId });

      if (written.length === 0) {
        throw new ArrivalLedgerVersionConflictError(saved.workspaceId.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async remove(removed: ArrivalLedger): Promise<void> {
    const gone = await this.context.db
      .delete(arrivalLedger)
      .where(
        and(
          eq(arrivalLedger.workspaceId, removed.workspaceId.value),
          eq(arrivalLedger.version, removed.version),
        ),
      )
      .returning({ workspaceId: arrivalLedger.workspaceId });

    if (gone.length === 0) {
      throw new ArrivalLedgerVersionConflictError(removed.workspaceId.value);
    }
  }
}
