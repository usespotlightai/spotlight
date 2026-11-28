import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  AppendedEntry,
  ControlPlaneEntry,
  JournalEntry,
  RunJournalPort,
} from '@runs/application/ports/run-journal.port';
import { JournalSeq } from '@runs/domain/value-objects/journal-seq.vo';
import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { encodedFacts } from '@runs/infrastructure/journal/control-plane-facts';
import { runJournalEntry } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq, lte, min, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleRunJournal implements RunJournalPort {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async append(
    attempt: RunAttempt,
    entries: readonly JournalEntry[],
  ): Promise<void> {
    if (entries.length === 0) {
      return;
    }

    const receivedAt = this.clock.now();

    await this.context.db
      .insert(runJournalEntry)
      .values(
        entries.map((entry) => ({
          runId: attempt.runId.value,
          attempt: attempt.number,
          seq: entry.seq,
          type: entry.type,
          at: entry.at,
          receivedAt,
          message: entry.message ?? null,
          data: entry.data ?? null,
        })),
      )
      .onConflictDoNothing({
        target: [
          runJournalEntry.runId,
          runJournalEntry.attempt,
          runJournalEntry.seq,
        ],
      });
  }

  async appendControlPlaneEntry(
    attempt: RunAttempt,
    entry: ControlPlaneEntry,
    occurrence: string,
  ): Promise<AppendedEntry> {
    const data = encodedFacts(entry);

    return this.context.inTransaction(async () => {
      await this.context.db.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`run-journal-control-plane:${attempt.runId.value}`}, 0))`,
      );

      const earlier = firstOf(
        await this.context.db
          .select({
            seq: runJournalEntry.seq,
            type: runJournalEntry.type,
            at: runJournalEntry.at,
            data: runJournalEntry.data,
          })
          .from(runJournalEntry)
          .where(
            and(
              eq(runJournalEntry.runId, attempt.runId.value),
              eq(runJournalEntry.occurrence, occurrence),
            ),
          ),
      );

      if (earlier) {
        return {
          seq: earlier.seq,
          type: earlier.type,
          at: earlier.at,
          ...(earlier.data === null ? {} : { data: earlier.data }),
          inserted: false,
        };
      }

      const lowest = firstOf(
        await this.context.db
          .select({ seq: min(runJournalEntry.seq) })
          .from(runJournalEntry)
          .where(
            and(
              eq(runJournalEntry.runId, attempt.runId.value),
              eq(runJournalEntry.attempt, attempt.number),
              lte(runJournalEntry.seq, JournalSeq.firstControlPlane),
            ),
          ),
      );
      const seq = JournalSeq.controlPlaneBelow(lowest?.seq ?? null).value;

      await this.context.db.insert(runJournalEntry).values({
        runId: attempt.runId.value,
        attempt: attempt.number,
        seq,
        type: entry.type,
        at: entry.at,
        receivedAt: this.clock.now(),
        message: null,
        data,
        occurrence,
      });

      return { seq, type: entry.type, at: entry.at, data, inserted: true };
    });
  }
}
