import { ItemArrived } from '@notifications/domain/events/item-arrived.event';
import {
  announcementKey,
  type InboxAnnouncement,
  type InboxRecount,
  type InboxSighting,
  type ArrivalLedgerer,
  watcherKey,
  watcherKeysOf,
} from '@notifications/domain/value-objects/inbox-sighting.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const FRESH_FOR_MS = 10 * 60_000;

interface Recount {
  readonly requestedAt: Date;
  readonly job: PendingJob;
}

interface ArrivalLedgerState {
  readonly workspaceId: WorkspaceId;
  readonly watching: readonly string[];
  readonly announced: readonly InboxAnnouncement[];
  readonly sightedAt: Date | null;
  // The version from which the count began that this ledger took last. Null when none did, or when the last one noted no version.
  readonly sightedFrom: number | null;
  readonly recount: Recount | null;
  readonly version: number;
}

export interface ArrivalLedgerSnapshot {
  readonly workspaceId: WorkspaceId;
  readonly watching: readonly string[];
  readonly announced: readonly InboxAnnouncement[];
  readonly sightedAt: Date | null;
  readonly sightedFrom: number | null;
  readonly recount: InboxRecount | null;
  readonly version: number;
}

export class ArrivalLedger
  extends EventRecorder
  implements HasPendingJob<ArrivalLedger>
{
  private constructor(private readonly state: ArrivalLedgerState) {
    super();
  }

  static start(workspaceId: WorkspaceId): ArrivalLedger {
    return new ArrivalLedger({
      workspaceId,
      watching: [],
      announced: [],
      sightedAt: null,
      sightedFrom: null,
      recount: null,
      version: 0,
    });
  }

  static rehydrate(snapshot: ArrivalLedgerSnapshot): ArrivalLedger {
    if (snapshot.version < 0) {
      throw new InconsistentStateError(
        'arrival ledger',
        'has a negative version',
      );
    }

    const keys = new Set(
      snapshot.announced.map((each) =>
        announcementKey(each.person, each.itemId),
      ),
    );

    if (keys.size !== snapshot.announced.length) {
      throw new InconsistentStateError(
        'arrival ledger',
        'announced the same item twice to one person',
      );
    }

    return new ArrivalLedger({
      ...snapshot,
      recount: snapshot.recount
        ? {
            requestedAt: snapshot.recount.requestedAt,
            job: PendingJob.rehydrate({
              attempts: snapshot.recount.attempts,
              nextAttemptAt: snapshot.recount.dueAt,
              waitingSince: snapshot.recount.waitingSince,
            }),
          }
        : null,
    });
  }

  static isFresh(askedAt: Date, at: Date): boolean {
    return at.getTime() - askedAt.getTime() <= FRESH_FOR_MS;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get watching(): readonly string[] {
    return this.state.watching;
  }

  get announced(): readonly InboxAnnouncement[] {
    return this.state.announced;
  }

  get sightedAt(): Date | null {
    return this.state.sightedAt;
  }

  get sightedFrom(): number | null {
    return this.state.sightedFrom;
  }

  get recount(): InboxRecount | null {
    const recount = this.state.recount;

    return recount
      ? {
          requestedAt: recount.requestedAt,
          attempts: recount.job.attempts,
          dueAt: recount.job.nextAttemptAt,
          waitingSince: recount.job.waitingSince,
        }
      : null;
  }

  get version(): number {
    return this.state.version;
  }

  get hasPendingJob(): boolean {
    return this.state.recount !== null;
  }

  get jobExhausted(): boolean {
    return this.state.recount?.job.exhausted ?? false;
  }

  recountRequested(at: Date): ArrivalLedger {
    const recount = this.state.recount;

    return this.with({
      recount: { requestedAt: at, job: recount?.job ?? PendingJob.fresh() },
    });
  }

  leaseJob(now: Date): ArrivalLedger {
    const recount = this.state.recount;

    if (!recount || !recount.job.isDue(now) || recount.job.exhausted) {
      throw new InconsistentStateError(
        'arrival ledger',
        'has no recount that is due',
      );
    }

    return this.with({ recount: { ...recount, job: recount.job.lease(now) } });
  }

  scheduleRetry(now: Date): ArrivalLedger {
    const recount = this.state.recount;

    return recount
      ? this.with({
          recount: { ...recount, job: recount.job.scheduleRetry(now) },
        })
      : this;
  }

  waitJob(now: Date): ArrivalLedger {
    const recount = this.state.recount;

    return recount
      ? this.with({ recount: { ...recount, job: recount.job.wait(now) } })
      : this;
  }

  deadLetter(): ArrivalLedger {
    return this.with({ recount: null });
  }

  // Servers do not agree on the time, so the order of the counts is that of the versions they began from: what is read
  // after a version was stored holds everything that was asked for up to it.
  sighted(input: {
    readonly people: readonly ArrivalLedgerer[];
    readonly sightings: readonly InboxSighting[];
    readonly readFrom: number;
    readonly readAt: Date;
  }): ArrivalLedger {
    const recount = this.recountAfterReadingFrom(input.readFrom);

    if (this.wasOvertakenUnnoted(input)) {
      return this.with({
        recount: recount ?? {
          requestedAt: input.readAt,
          job: PendingJob.fresh(),
        },
      });
    }

    if (
      this.state.sightedFrom !== null &&
      input.readFrom <= this.state.sightedFrom
    ) {
      return this.with({ recount });
    }

    const watched = new Set(this.state.watching);
    const before = new Map(
      this.state.announced.map((each) => [
        announcementKey(each.person, each.itemId),
        each,
      ]),
    );
    const asking = input.sightings.filter((each) => each.asks);
    const arrivals = asking.filter((each) => {
      const last = before.get(announcementKey(each.person.value, each.itemId));

      if (last !== undefined) {
        return this.hasAskedAgain(each, last);
      }

      if (each.opened && this.mayHaveForgotten(each.askedAt)) {
        return false;
      }

      return (
        watched.has(
          watcherKey(each.person.value, each.teamId?.value ?? null),
        ) || ArrivalLedger.isFresh(each.askedAt, input.readAt)
      );
    });

    const next = this.with({
      watching: input.people.flatMap(watcherKeysOf),
      announced: asking.map((each) => ({
        person: each.person.value,
        itemId: each.itemId,
        askedAt: each.askedAt,
        opened: each.opened,
      })),
      sightedAt: input.readAt,
      sightedFrom: input.readFrom,
      recount,
    });

    for (const each of arrivals) {
      next.record(
        new ItemArrived(
          this.state.workspaceId,
          each.teamId,
          each.person,
          each.itemId,
          each.kind,
          each.title,
          each.summary,
          each.askedAt,
        ),
      );
    }

    return next;
  }

  // A server of the last version notes no version. When it stored a count with a later time since this one began, nobody knows
  // which of the two read last, so the inboxes are counted once more.
  private wasOvertakenUnnoted(count: {
    readonly readFrom: number;
    readonly readAt: Date;
  }): boolean {
    return (
      this.state.sightedFrom === null &&
      this.state.sightedAt !== null &&
      count.readFrom < this.state.version &&
      count.readAt <= this.state.sightedAt
    );
  }

  // At another time, not only at a later one: the server that asked again may have a clock behind. What a count without a
  // version announced can have the time of another note, so there only a later time is a new question.
  // A failure that comes again keeps its time, but nobody has opened it any more.
  private hasAskedAgain(now: InboxSighting, last: InboxAnnouncement): boolean {
    const askedAt = now.askedAt.getTime();
    const lastAskedAt = last.askedAt.getTime();

    return (
      (last.opened && !now.opened) ||
      (this.state.sightedFrom === null
        ? askedAt > lastAskedAt
        : askedAt !== lastAskedAt)
    );
  }

  // A count without a version, which a server of the last version makes, forgets a question once somebody opens it. So whether
  // it was announced is not known. What was asked not long before that count, or after it, is rather announced twice than never.
  private mayHaveForgotten(askedAt: Date): boolean {
    return (
      this.state.sightedFrom === null &&
      this.state.sightedAt !== null &&
      !ArrivalLedger.isFresh(askedAt, this.state.sightedAt)
    );
  }

  private recountAfterReadingFrom(version: number): Recount | null {
    const recount = this.state.recount;

    return recount && this.state.version !== version
      ? { requestedAt: recount.requestedAt, job: PendingJob.fresh() }
      : null;
  }

  private with(change: Partial<ArrivalLedgerState>): ArrivalLedger {
    const next = new ArrivalLedger({ ...this.state, ...change });
    next.inheritEvents(this);

    return next;
  }
}
