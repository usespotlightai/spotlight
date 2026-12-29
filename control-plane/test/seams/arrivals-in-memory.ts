// The inbox arrivals of one workspace in memory: who is in it, what waits for them, and the servers that count it.
//
// The ledger is stored as its table stores it: a find gives a copy, a save checks the version and tells the arrivals only when it is stored, and
// a server that takes the due count locks it until its transaction ends, so another server finds none.
import { ArrivalRecounts } from '@notifications/application/services/arrival-recounts.service';
import { ArrivalLedger } from '@notifications/domain/aggregates/arrival-ledger.aggregate';
import { ItemArrived } from '@notifications/domain/events/item-arrived.event';
import { ArrivalLedgerVersionConflictError } from '@notifications/domain/exceptions/arrival-ledger-version-conflict.error';
import type { ArrivalLedgerRepository } from '@notifications/domain/repositories/arrival-ledger.repository';
import {
  announcedColumnsOf,
  announcedIn,
  sightedColumnsOf,
  sightedFromIn,
} from '@notifications/infrastructure/persistence/drizzle/last-version-rows';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { MemberInbox } from '@work/application/ports/member-inboxes.port';

import {
  countedByLastVersion,
  type LedgerRow,
  requestedByLastVersion,
} from './last-version-arrivals';

export const WORKSPACE = 'ws_1';

export interface Told {
  readonly event: ItemArrived;
  readonly at: number;
}

const rowOf = (ledger: ArrivalLedger, version: number): LedgerRow =>
  structuredClone({
    workspaceId: ledger.workspaceId.value,
    watching: [...ledger.watching],
    ...announcedColumnsOf(ledger.announced),
    ...sightedColumnsOf(ledger),
    recountRequestedAt: ledger.recount?.requestedAt ?? null,
    jobAttempts: ledger.recount?.attempts ?? 0,
    jobDueAt: ledger.recount?.dueAt ?? null,
    waitingSince: ledger.recount?.waitingSince ?? null,
    version,
  });

const ledgerOf = (row: LedgerRow): ArrivalLedger =>
  ArrivalLedger.rehydrate({
    workspaceId: WorkspaceId.of(row.workspaceId),
    watching: row.watching,
    announced: announcedIn(row),
    sightedAt: row.sightedAt,
    sightedFrom: sightedFromIn(row),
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

export class ArrivalsInMemory {
  readonly told: Told[] = [];
  // Problems of a count that Spotlight reports, and does not repair by itself.
  readonly reported: string[] = [];
  #now: number;
  #stored: LedgerRow | null = null;
  #lockedBy: symbol | null = null;

  constructor(
    start: number,
    private readonly inboxes: () => Promise<readonly MemberInbox[]>,
  ) {
    this.#now = start;
  }

  // No two looks at the clock say the same.
  clockTo(at: number): void {
    this.#now = Math.max(this.#now, at);
  }

  get now(): number {
    return this.#now;
  }

  // When the count that waits comes due, or null when none waits.
  get dueAt(): number | null {
    return this.#stored?.recountRequestedAt
      ? (this.#stored.jobDueAt?.getTime() ?? this.#now)
      : null;
  }

  // How far its clock is ahead, or behind when below zero.
  server(ahead = 0): ArrivalRecounts {
    const own = Symbol('server');
    const transaction: TransactionPort = {
      inTransaction: async (work) => {
        try {
          return await work();
        } finally {
          if (this.#lockedBy === own) {
            this.#lockedBy = null;
          }
        }
      },
    };

    return new ArrivalRecounts(
      this.ledgersOf(own),
      {
        of: (workspaceId) =>
          workspaceId === WORKSPACE
            ? this.inboxes()
            : Promise.reject(new Error(`No workspace ${workspaceId}`)),
        itemOf: () => Promise.reject(new Error('A count reads all inboxes')),
      },
      { now: () => new Date((this.#now += 1) + ahead), sleep: async () => {} },
      transaction,
      partial<LoggerPort>({
        info: () => {},
        warn: () => {},
        error: () => {},
      }),
      { report: (error) => this.reported.push(String(error)) },
      partial<TelemetryPort>({
        inSpan: (_name, _about, work) => work(),
        count: () => {},
      }),
    );
  }

  requestedByLastVersion(): void {
    this.#stored =
      this.#stored &&
      requestedByLastVersion(this.#stored, new Date((this.#now += 1)));
  }

  async countedByLastVersion(): Promise<void> {
    if (!this.#stored) {
      throw new Error('Nobody counted the inboxes before');
    }

    const readAt = new Date((this.#now += 1));
    const { row, told } = countedByLastVersion(
      this.#stored,
      await this.inboxes(),
      readAt,
    );

    this.#stored = row;
    this.told.push(...told.map((event) => ({ event, at: this.#now })));
  }

  private ledgersOf(own: symbol): ArrivalLedgerRepository {
    const found = (): ArrivalLedger | null =>
      this.#stored && ledgerOf(this.#stored);
    const stored = (ledger: ArrivalLedger, version: number): void => {
      this.#stored = rowOf(ledger, version);

      for (const event of ledger.pullEvents()) {
        if (!(event instanceof ItemArrived)) {
          throw new Error(`The ledger told ${event.kind}`);
        }
        this.told.push({ event, at: this.#now });
      }
    };
    const assertLatest = (ledger: ArrivalLedger): void => {
      if (
        !this.#stored ||
        ledger.workspaceId.value !== this.#stored.workspaceId ||
        ledger.version !== this.#stored.version
      ) {
        throw new ArrivalLedgerVersionConflictError(ledger.workspaceId.value);
      }
    };

    return {
      find: async (workspaceId) =>
        workspaceId.equals(WorkspaceId.of(WORKSPACE)) ? found() : null,
      nextDueJob: async (now) => {
        const ledger = found();
        const due = ledger?.recount;

        if (
          !due ||
          (due.dueAt !== null && due.dueAt > now) ||
          (this.#lockedBy !== null && this.#lockedBy !== own)
        ) {
          return null;
        }

        this.#lockedBy = own;

        return ledger;
      },
      add: async (ledger) => {
        if (this.#stored) {
          throw new ArrivalLedgerVersionConflictError(ledger.workspaceId.value);
        }
        stored(ledger, ledger.version);
      },
      save: async (ledger) => {
        assertLatest(ledger);
        stored(ledger, ledger.version + 1);
      },
      remove: async (ledger) => {
        assertLatest(ledger);
        this.#stored = null;
      },
    };
  }
}
