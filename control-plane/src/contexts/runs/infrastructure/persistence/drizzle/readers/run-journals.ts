import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  isSortableTime,
  pageOf,
  sortableTime,
  sortableTimeOf,
} from '@platform/persistence/drizzle/keyset';
import { cursorOf } from '@platform/persistence/drizzle/page-cursor';
import type {
  RecordedAttempt,
  RecordedAttemptsPage,
  RunChanges,
  RunJournal,
  RunStepCounts,
  RunTrailRead,
} from '@runs/application/contracts/run-journal.contract';
import type { RunJournalsPort } from '@runs/application/ports/run-journals.port';
import { stepNumber } from '@runs/domain/services/journal-step-numbers';
import {
  HARNESS_CONNECTED,
  WORKING_COPY_READY,
} from '@runs/domain/value-objects/journal-entry-type';
import { isJournalledAttempt } from '@runs/domain/value-objects/run-journalled-attempts';
import {
  RunSpend,
  type SpendAcross,
} from '@runs/domain/value-objects/run-spend.vo';
import { readingOf } from '@runs/infrastructure/journal/attempt-reading';
import {
  CHANGED_PATHS_TYPES,
  ChangedPaths,
} from '@runs/infrastructure/journal/changed-paths';
import {
  HARNESS_FRAME,
  harnessConnectedOf,
  harnessEventOf,
} from '@runs/infrastructure/journal/harness-events';
import { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';
import { Reported } from '@runs/infrastructure/otel/reported';
import { recordedSpendOf } from '@runs/infrastructure/persistence/drizzle/readers/run-usages.reader';
import { sessionTotalsBefore } from '@runs/infrastructure/persistence/drizzle/readers/session-totals.reader';
import { RunSpecPersistence } from '@runs/infrastructure/persistence/drizzle/run-spec.persistence';
import {
  run,
  runJournalEntry,
  runUsage,
} from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { InvalidPageCursorError } from '@shared-kernel/application/errors/invalid-page-cursor.error';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { and, asc, eq, gte, inArray, ne, type SQL, sql } from 'drizzle-orm';

const ATTEMPT_CURSOR = /^(\d+):(.+)$/s;

const attemptCursorOf = (
  id: string,
): { readonly runId: string; readonly attempt: number } | null => {
  const found = ATTEMPT_CURSOR.exec(id);
  const attempt = Number(found?.[1]);

  return found?.[2] !== undefined && Number.isSafeInteger(attempt)
    ? { runId: found[2], attempt }
    : null;
};

const factsOf = (across: SpendAcross): RunJournal['runSpend'] =>
  across.known
    ? {
        known: true,
        totalCost: across.spend.totalCost,
        meteredCost: across.spend.meteredCost,
      }
    : { known: false };

interface AttemptJournal {
  readonly journal: JournalBuilder;
  readonly reported: Reported;
  readonly journalled: boolean;
}

const journalledRow = (row: {
  readonly attempt: number;
  readonly runAttempt: number;
  readonly suspendedAttempts: readonly number[];
}): boolean =>
  isJournalledAttempt(row.attempt, {
    attempt: row.runAttempt,
    suspendedAttempts: row.suspendedAttempts,
  });

const idsOf = (runIds: readonly RunId[]): string[] => [
  ...new Set(runIds.map((each) => each.value)),
];

@Injectable()
export class DrizzleRunJournals implements RunJournalsPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async ofRuns(runIds: readonly RunId[]): Promise<RunJournal[]> {
    const ids = idsOf(runIds);

    if (ids.length === 0) {
      return [];
    }

    const [journals, recorded] = await Promise.all([
      this.readings(ids),
      this.recordedSpends(ids),
    ]);
    const spends = new Map<string, SpendAcross>(recorded);

    for (const runId of ids) {
      if (!spends.has(runId)) {
        spends.set(
          runId,
          RunSpend.across(
            [...journals.entries()]
              .filter(([at]) => itemAt(at.split(':'), 0) === runId)
              .map(([, reading]) =>
                readingOf(reading.journal, reading.journalled),
              ),
          ),
        );
      }
    }

    return [...journals.entries()].flatMap(([at, reading]) => {
      const parts = at.split(':');
      const runId = itemAt(parts, 0) ?? '';
      const attempted = Number(itemAt(parts, 1) ?? 1);
      const spend = spends.get(runId);

      if (!reading.journalled || !spend) {
        return [];
      }

      return {
        runId,
        attempt: attempted,
        firstStep: stepNumber(attempted, 0),
        steps: reading.journal.steps(),
        spans: reading.reported.spans(),
        ms: reading.journal.ms(),
        marks: reading.journal.marks(),
        spent: reading.journal.spent(),
        runSpend: factsOf(spend),
        egressEnforcement: reading.journal.egressEnforcement(),
        activity: reading.journal.activity(),
        background: reading.journal.background(),
        workingCopyDiff: reading.journal.workingCopyDiff(),
      };
    });
  }

  async countsOf(
    runIds: readonly RunId[],
  ): Promise<Map<string, RunStepCounts>> {
    const counts = new Map<string, RunStepCounts>();

    for (const journal of await this.ofRuns(runIds)) {
      const before = counts.get(journal.runId) ?? {
        stepCount: 0,
        messageCount: 0,
      };
      const messages = journal.steps.filter(
        (step) => step.kind === 'message',
      ).length;

      counts.set(journal.runId, {
        stepCount: before.stepCount + journal.steps.length - messages,
        messageCount: before.messageCount + messages,
      });
    }

    return counts;
  }

  async changesOf(runIds: readonly RunId[]): Promise<RunChanges[]> {
    const ids = idsOf(runIds);

    if (ids.length === 0) {
      return [];
    }

    const outputs = await this.journalled(
      and(
        inArray(runJournalEntry.runId, ids),
        inArray(runJournalEntry.type, [...CHANGED_PATHS_TYPES]),
      ),
      [
        asc(run.createdAt),
        asc(run.id),
        asc(runJournalEntry.attempt),
        asc(runJournalEntry.seq),
      ],
    );
    const changed = new Map<string, ChangedPaths>();
    const checkouts = new Map<string, readonly string[]>();

    for (const row of outputs) {
      const paths = changed.get(row.runId) ?? new ChangedPaths();
      paths.take(row);
      changed.set(row.runId, paths);
      checkouts.set(
        row.runId,
        checkouts.get(row.runId) ??
          RunSpecPersistence.checkoutFoldersIn(row.checkouts),
      );
    }

    return [...changed].flatMap(([runId, paths]) => {
      const taken = paths.paths();

      return taken.length > 0
        ? [{ runId, paths: taken, checkouts: checkouts.get(runId) ?? [] }]
        : [];
    });
  }

  async trailOf(runId: RunId, attempt: number): Promise<RunTrailRead> {
    const entries = await this.entries(
      and(
        eq(runJournalEntry.runId, runId.value),
        eq(runJournalEntry.attempt, attempt),
        ne(runJournalEntry.type, HARNESS_FRAME),
      ),
      [asc(runJournalEntry.seq)],
    );
    const first = itemAt(entries, 0);

    if (!first) {
      return { kind: 'missing' };
    }

    try {
      const before = await sessionTotalsBefore(this.db, [runId.value]);
      const journal = new JournalBuilder(
        first.createdAt,
        before.get(runId.value),
      );

      for (const row of entries) {
        journal.take({
          type: row.type,
          at: row.at,
          message: row.message,
          data: row.data,
        });
      }

      const trail = journal.trail();

      return {
        kind: 'read',
        trail: {
          runId: runId.value,
          attempt,
          ...trail,
          calls: trail.calls.map(({ position, ...call }) => ({
            ...call,
            journalStep: stepNumber(attempt, position),
          })),
        },
      };
    } catch (error) {
      return { kind: 'unbuilt', error };
    }
  }

  async recordedAttemptsOf(
    runIds: readonly RunId[],
  ): Promise<RecordedAttempt[]> {
    const ids = idsOf(runIds);

    if (ids.length === 0) {
      return [];
    }

    return this.db
      .select({
        runId: runUsage.runId,
        attempt: runUsage.attempt,
        recordedAt: runUsage.recordedAt,
      })
      .from(runUsage)
      .where(inArray(runUsage.runId, ids))
      .orderBy(asc(runUsage.runId), asc(runUsage.attempt));
  }

  async recordedAttemptsSince(
    since: Date,
    after: string | null,
    max: number,
  ): Promise<RecordedAttemptsPage> {
    const from = sortableTimeOf(since);
    const cursor = cursorOf(after, (key) => isSortableTime(key) && key >= from);
    const place = cursor ? attemptCursorOf(cursor.id) : null;

    if (cursor && !place) {
      throw new InvalidPageCursorError();
    }

    const rows = await this.db
      .select({
        runId: runUsage.runId,
        attempt: runUsage.attempt,
        recordedAt: runUsage.recordedAt,
        sortable: sortableTime(runUsage.recordedAt),
      })
      .from(runUsage)
      .where(
        and(
          gte(runUsage.recordedAt, since),
          cursor && place
            ? sql`(${runUsage.recordedAt}, ${runUsage.runId}, ${runUsage.attempt}) > (${cursor.key}::timestamp at time zone 'UTC', ${place.runId}, ${place.attempt})`
            : undefined,
        ),
      )
      .orderBy(
        asc(runUsage.recordedAt),
        asc(runUsage.runId),
        asc(runUsage.attempt),
      )
      .limit(max + 1);
    const page = pageOf(rows, max, (row) => ({
      key: row.sortable,
      id: `${row.attempt}:${row.runId}`,
    }));

    return {
      attempts: page.items.map(({ sortable: _sortable, ...row }) => row),
      next: page.next,
    };
  }

  async workingCopyReadyAt(runId: RunId): Promise<Date | null> {
    const ready = await this.db
      .select({ at: runJournalEntry.at })
      .from(runJournalEntry)
      .innerJoin(
        run,
        and(
          eq(run.id, runJournalEntry.runId),
          eq(run.startedFromAttempt, runJournalEntry.attempt),
        ),
      )
      .where(
        and(
          eq(runJournalEntry.runId, runId.value),
          eq(runJournalEntry.type, WORKING_COPY_READY),
        ),
      )
      .orderBy(asc(runJournalEntry.seq))
      .limit(1);

    return firstOf(ready)?.at ?? null;
  }

  async lastWordsReceivedAt(runId: RunId): Promise<Date | null> {
    const rows = await this.db
      .select({
        attempt: runJournalEntry.attempt,
        type: runJournalEntry.type,
        data: runJournalEntry.data,
        receivedAt: runJournalEntry.receivedAt,
        runAttempt: run.attempt,
        suspendedAttempts: run.suspendedAttempts,
      })
      .from(runJournalEntry)
      .innerJoin(run, eq(run.id, runJournalEntry.runId))
      .where(
        and(
          eq(runJournalEntry.runId, runId.value),
          inArray(runJournalEntry.type, [
            HARNESS_CONNECTED,
            'message',
            'child.changed',
          ]),
        ),
      )
      .orderBy(asc(runJournalEntry.attempt), asc(runJournalEntry.seq));
    const reading = new Set<number>();
    const children = new Set<string>();
    let latest: Date | null = null;

    for (const row of rows) {
      const journalled = isJournalledAttempt(row.attempt, {
        attempt: row.runAttempt,
        suspendedAttempts: row.suspendedAttempts,
      });

      if (!journalled) {
        continue;
      }

      if (row.type === HARNESS_CONNECTED) {
        if (harnessConnectedOf(row)) {
          reading.add(row.attempt);
        } else {
          reading.delete(row.attempt);
        }
        continue;
      }

      const event = reading.has(row.attempt) ? harnessEventOf(row) : null;

      if (event?.type === 'child.changed') {
        children.add(event.data.child);
        continue;
      }

      const toThePerson =
        event?.type === 'message' &&
        event.data.role === 'agent' &&
        event.data.text.length > 0 &&
        !(nonEmpty(event.data.session) && children.has(event.data.session));

      if (toThePerson && (!latest || row.receivedAt > latest)) {
        latest = row.receivedAt;
      }
    }

    return latest;
  }

  private async recordedSpends(
    ids: string[],
  ): Promise<Map<string, SpendAcross>> {
    const rows = await this.db
      .select({
        runId: runUsage.runId,
        harnessCost: runUsage.harnessCost,
        harnessCurrency: runUsage.harnessCurrency,
        metered: runUsage.metered,
        unknownBecause: runUsage.unknownBecause,
      })
      .from(runUsage)
      .innerJoin(
        run,
        and(eq(run.id, runUsage.runId), eq(run.attempt, runUsage.attempt)),
      )
      .where(inArray(runUsage.runId, ids));

    return new Map(
      rows.map(
        ({ runId, metered, unknownBecause, ...row }): [string, SpendAcross] => [
          runId,
          unknownBecause === null && metered
            ? { known: true, spend: recordedSpendOf({ ...row, metered }) }
            : { known: false },
        ],
      ),
    );
  }

  private async readings(ids: string[]): Promise<Map<string, AttemptJournal>> {
    const entries = await this.entries(
      and(
        inArray(runJournalEntry.runId, ids),
        ne(runJournalEntry.type, HARNESS_FRAME),
      ),
      [
        asc(runJournalEntry.runId),
        asc(runJournalEntry.attempt),
        asc(runJournalEntry.seq),
      ],
    );
    const before = await sessionTotalsBefore(this.db, ids);
    const journals = new Map<string, AttemptJournal>();

    for (const row of entries) {
      const at = `${row.runId}:${row.attempt}`;
      const reading = journals.get(at) ?? {
        journal: new JournalBuilder(row.createdAt, before.get(row.runId)),
        reported: new Reported(),
        journalled: journalledRow(row),
      };
      const event = {
        type: row.type,
        at: row.at,
        message: row.message,
        data: row.data,
      };

      reading.journal.take(event);
      reading.reported.take(event);
      journals.set(at, reading);
    }

    return journals;
  }

  private async journalled(which: SQL | undefined, order: SQL[]) {
    return (await this.entries(which, order)).filter(journalledRow);
  }

  private entries(which: SQL | undefined, order: SQL[]) {
    return this.db
      .select({
        runId: runJournalEntry.runId,
        attempt: runJournalEntry.attempt,
        type: runJournalEntry.type,
        at: runJournalEntry.at,
        message: runJournalEntry.message,
        data: runJournalEntry.data,
        createdAt: run.createdAt,
        runAttempt: run.attempt,
        suspendedAttempts: run.suspendedAttempts,
        checkouts: sql<unknown>`${run.spec} -> 'checkouts'`,
      })
      .from(runJournalEntry)
      .innerJoin(run, eq(run.id, runJournalEntry.runId))
      .where(which)
      .orderBy(...order);
  }
}
