import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  isSortableTime,
  newerThan,
  pageOf,
  sortableTime,
  sortableTimeOf,
} from '@platform/persistence/drizzle/keyset';
import { cursorOf } from '@platform/persistence/drizzle/page-cursor';
import type {
  BeforeUsage,
  DueRun,
  RecordedRuns,
  RecordedUsage,
  RunUsageWriterPort,
  UsageReadings,
  UsageRecording,
} from '@runs/application/ports/run-usage-writer.port';
import type {
  RecordedRunUsage,
  UsingRun,
} from '@runs/domain/entities/recorded-run-usage.entity';
import { Money } from '@runs/domain/value-objects/money.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { isJournalledAttempt } from '@runs/domain/value-objects/run-journalled-attempts';
import {
  MeasuredRunUsage,
  type RunUsage,
  UnknownRunUsage,
} from '@runs/domain/value-objects/run-usage.vo';
import { Tokens } from '@runs/domain/value-objects/tokens.vo';
import { ToolUse } from '@runs/domain/value-objects/tool-use.vo';
import { readingOf } from '@runs/infrastructure/journal/attempt-reading';
import { HARNESS_FRAME } from '@runs/infrastructure/journal/harness-events';
import { JournalBuilder } from '@runs/infrastructure/journal/journal-builder';
import { recordedAgentSpendOf } from '@runs/infrastructure/persistence/drizzle/readers/run-usages.reader';
import {
  sessionTotalsBefore,
  startedEarlierForTheSame,
} from '@runs/infrastructure/persistence/drizzle/readers/session-totals.reader';
import { RunRequesterPersistence } from '@runs/infrastructure/persistence/drizzle/run-requester.persistence';
import {
  run,
  runJournalEntry,
  runSessionTotal,
  type RunUsageSpent,
  runUsage,
  runUsageDue,
  runUsageSweep,
} from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LatencyHistogram } from '@shared-kernel/domain/value-objects/latency-histogram.vo';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  ne,
  notExists,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

type UsageRow = typeof runUsage.$inferSelect;

const ENDED_RUNS_SWEEP = 'ended-runs-without-usage';

const NEVER_SWEPT = new Date(0);

const unmeasured = (): InconsistentStateError =>
  new InconsistentStateError(
    'run usage',
    'is neither measured nor unknown for a reason',
  );

const storedUsageOf = (row: UsageRow): RunUsage => {
  if (row.unknownBecause !== null) {
    return UnknownRunUsage.because(row.unknownBecause);
  }

  const { steps, errors, changedLines, tools, metered } = row;

  if (
    steps === null ||
    errors === null ||
    changedLines === null ||
    tools === null ||
    metered === null
  ) {
    throw unmeasured();
  }

  const spent = recordedAgentSpendOf(row);

  return MeasuredRunUsage.of({
    ms: row.ms,
    steps,
    errors,
    changedLines,
    contextTokens: row.contextTokens,
    contextWindow: row.contextWindow,
    contextOverflowed: row.contextOverflowed,
    harnessCost: Money.maybe(row.harnessCost, row.harnessCurrency),
    spentCosts: spent.costs.map((each) => Money.of(each.amount, each.currency)),
    unpricedCalls: spent.unpricedCalls,
    tokens: Tokens.of({
      input: row.inputTokens,
      output: row.outputTokens,
      cacheRead: row.cacheReadTokens,
      cacheWrite: row.cacheWriteTokens,
    }),
    tools: ToolUse.of({
      servers: tools.servers.map((each) => ({
        ...each,
        latency: LatencyHistogram.of(each.latency),
      })),
      skills: tools.skills,
    }),
    metered: ModelUsage.rehydrate(metered),
  });
};

const storedSpentOf = (spent: {
  readonly spentCosts: readonly Money[];
  readonly unpricedCalls: number;
}): RunUsageSpent => ({
  costs: spent.spentCosts.map((each) => ({
    amount: each.amount,
    currency: each.currency,
  })),
  unpriced: spent.unpricedCalls,
});

const UNMEASURED = {
  ms: null,
  steps: null,
  errors: null,
  changedLines: null,
  contextTokens: null,
  contextWindow: null,
  contextOverflowed: false,
  harnessCost: null,
  harnessCurrency: null,
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  tools: null,
  metered: null,
  spent: null,
} as const;

const storedMeasuresOf = (usage: RunUsage) =>
  usage.known
    ? {
        ms: usage.ms,
        steps: usage.steps,
        errors: usage.errors,
        changedLines: usage.changedLines,
        contextTokens: usage.contextTokens,
        contextWindow: usage.contextWindow,
        contextOverflowed: usage.contextOverflowed,
        harnessCost: usage.harnessCost?.amount ?? null,
        harnessCurrency: usage.harnessCost?.currency ?? null,
        inputTokens: usage.tokens.input,
        outputTokens: usage.tokens.output,
        cacheReadTokens: usage.tokens.cacheRead,
        cacheWriteTokens: usage.tokens.cacheWrite,
        tools: {
          servers: usage.tools.servers.map((each) => ({
            server: each.server,
            calls: each.calls,
            failed: each.failed,
            latency: [...each.latency.counts],
            lastCallFailed: each.lastCallFailed,
          })),
          skills: [...usage.tools.skills],
        },
        metered: {
          calls: usage.metered.calls,
          inputTokens: usage.metered.inputTokens,
          outputTokens: usage.metered.outputTokens,
          costs: usage.metered.costs.map((each) => ({ ...each })),
          unpriced: usage.metered.unpriced,
        },
        spent: storedSpentOf(usage),
        unknownBecause: null,
      }
    : { ...UNMEASURED, unknownBecause: usage.reason };

const idsOf = (rows: readonly { readonly id: string }[]): readonly RunId[] =>
  rows.map((each) => RunId.of(each.id));

const lockedRunRowOf = async (context: DrizzleContext, runId: RunId) =>
  firstOf(
    await context.db
      .select({
        attempt: run.attempt,
        suspended: run.suspendedAttempts,
        workspaceId: run.workspaceId,
        requesterOwner: run.requesterOwner,
        requesterKind: run.requesterKind,
        requesterId: run.requesterId,
        requesterToken: run.requesterToken,
        teamId: run.teamId,
        listed: run.listed,
        endedAt: run.endedAt,
      })
      .from(run)
      .where(eq(run.id, runId.value))
      .for('update'),
  );

type LockedRunRow = NonNullable<Awaited<ReturnType<typeof lockedRunRowOf>>>;

const usingRunOf = (runId: RunId, row: LockedRunRow): UsingRun => ({
  id: runId,
  workspaceId: WorkspaceId.of(row.workspaceId),
  requester: RunRequesterPersistence.fromRow(row),
  listed: row.listed,
  attempt: RunAttempt.of(runId, row.attempt),
});

const usageReadingsOf = async (
  context: DrizzleContext,
  runId: RunId,
  found: LockedRunRow,
): Promise<UsageReadings> => {
  const entries = await context.db
    .select({
      attempt: runJournalEntry.attempt,
      type: runJournalEntry.type,
      at: runJournalEntry.at,
      message: runJournalEntry.message,
      data: runJournalEntry.data,
    })
    .from(runJournalEntry)
    .where(
      and(
        eq(runJournalEntry.runId, runId.value),
        ne(runJournalEntry.type, HARNESS_FRAME),
      ),
    )
    .orderBy(asc(runJournalEntry.attempt), asc(runJournalEntry.seq));

  const before = (await sessionTotalsBefore(context.db, [runId.value])).get(
    runId.value,
  );

  return {
    run: usingRunOf(runId, found),
    readings: () => {
      const journals = new Map<number, JournalBuilder>([
        [found.attempt, new JournalBuilder(null, before)],
      ]);

      for (const row of entries) {
        const journal =
          journals.get(row.attempt) ?? new JournalBuilder(null, before);

        journals.set(row.attempt, journal);
        journal.take(row);
      }

      return [...journals.entries()]
        .sort(([one], [other]) => one - other)
        .map(([attempt, journal]) =>
          readingOf(
            journal,
            isJournalledAttempt(attempt, {
              attempt: found.attempt,
              suspendedAttempts: found.suspended,
            }),
          ),
        );
    },
  };
};

@Injectable()
export class DrizzleRunUsages implements RunUsageWriterPort {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  beforeUsageRecorded<T>(
    runId: RunId,
    work: () => Promise<T>,
  ): Promise<BeforeUsage<T>> {
    return this.context.inTransaction(async () => {
      const locked = firstOf(
        await this.context.db
          .select({ attempt: run.attempt })
          .from(run)
          .where(eq(run.id, runId.value))
          .for('share'),
      );
      const recorded = locked
        ? await this.context.db
            .select({ runId: runUsage.runId })
            .from(runUsage)
            .where(
              and(
                eq(runUsage.runId, runId.value),
                eq(runUsage.attempt, locked.attempt),
              ),
            )
        : [];

      if (recorded.length > 0) {
        return { recorded: true };
      }

      return { recorded: false, done: await work() };
    });
  }

  record(
    runId: RunId,
    usageOf: (read: UsageReadings) => RecordedRunUsage,
  ): Promise<UsageRecording> {
    return this.recordEnded(runId, async (found) => {
      const recorded = usageOf(
        await usageReadingsOf(this.context, runId, found),
      );

      await this.insert(recorded);
      await this.keepTotals(recorded);
    });
  }

  recordApart(
    runId: RunId,
    usageOf: (read: UsageReadings) => RecordedRunUsage,
  ): Promise<UsageRecording> {
    return this.context.inSavepoint(() => this.record(runId, usageOf));
  }

  async earlierDueOf(runId: RunId): Promise<readonly RunId[]> {
    const earlier = alias(run, 'earlier');

    return idsOf(
      await this.context.db
        .select({ id: earlier.id })
        .from(run)
        .innerJoin(earlier, startedEarlierForTheSame(earlier))
        .innerJoin(runUsageDue, eq(runUsageDue.runId, earlier.id))
        .where(and(eq(run.id, runId.value), isNotNull(earlier.endedAt)))
        .orderBy(asc(earlier.createdAt), asc(earlier.id)),
    );
  }

  recordUnread(
    runId: RunId,
    usageOf: (run: UsingRun) => RecordedRunUsage,
  ): Promise<UsageRecording> {
    return this.recordEnded(runId, async (found) =>
      this.insert(usageOf(usingRunOf(runId, found))),
    );
  }

  recordUnannounced(
    runId: RunId,
    usage: UnknownRunUsage,
  ): Promise<UsageRecording> {
    return this.recordEnded(runId, async (found) => {
      await this.context.db
        .insert(runUsage)
        .values({
          runId: runId.value,
          attempt: found.attempt,
          ...storedMeasuresOf(usage),
        })
        .onConflictDoNothing();
    });
  }

  async noteDue(runId: RunId, at: Date): Promise<void> {
    await this.context.db
      .insert(runUsageDue)
      .values({ runId: runId.value, notedAt: at })
      .onConflictDoNothing();
  }

  sweepEndedWithoutUsage(
    at: Date,
    overlapMs: number,
    max: number,
  ): Promise<number> {
    return this.context.inTransaction(async () => {
      await this.context.db
        .insert(runUsageSweep)
        .values({ sweep: ENDED_RUNS_SWEEP, sweptAt: NEVER_SWEPT })
        .onConflictDoNothing();

      const mark = firstOf(
        await this.context.db
          .select({ sweptAt: runUsageSweep.sweptAt })
          .from(runUsageSweep)
          .where(eq(runUsageSweep.sweep, ENDED_RUNS_SWEEP))
          .for('update'),
      );

      if (!mark) {
        throw new InconsistentStateError(
          'run usage sweep',
          'has no mark after it was written',
        );
      }

      const noted = await this.context.db
        .insert(runUsageDue)
        .select(
          this.context.db
            .select({
              runId: run.id,
              notedAt: sql<Date>`${run.updatedAt}`.as('noted_at'),
              attempts: sql<number>`0`.as('attempts'),
            })
            .from(run)
            .where(
              and(
                isNotNull(run.endedAt),
                gte(
                  run.updatedAt,
                  new Date(mark.sweptAt.getTime() - overlapMs),
                ),
                notExists(this.usageOfRun()),
                notExists(this.dueOfRun()),
              ),
            )
            .orderBy(asc(run.updatedAt), asc(run.id))
            .limit(max),
        )
        .onConflictDoNothing()
        .returning({ notedAt: runUsageDue.notedAt });
      const through =
        noted.length < max
          ? at
          : new Date(Math.max(...noted.map((each) => each.notedAt.getTime())));

      if (through > mark.sweptAt) {
        await this.context.db
          .update(runUsageSweep)
          .set({ sweptAt: through })
          .where(eq(runUsageSweep.sweep, ENDED_RUNS_SWEEP));
      }

      return noted.length;
    });
  }

  async leaseDue(
    notedBefore: Date,
    at: Date,
    max: number,
  ): Promise<readonly DueRun[]> {
    const leased = await this.context.db
      .update(runUsageDue)
      .set({ notedAt: at, attempts: sql`${runUsageDue.attempts} + 1` })
      .where(
        inArray(
          runUsageDue.runId,
          this.context.db
            .select({ runId: runUsageDue.runId })
            .from(runUsageDue)
            .where(lt(runUsageDue.notedAt, notedBefore))
            .orderBy(asc(runUsageDue.notedAt), asc(runUsageDue.runId))
            .limit(max)
            .for('update', { skipLocked: true }),
        ),
      )
      .returning({ id: runUsageDue.runId, attempts: runUsageDue.attempts });

    return leased.map((each) => ({
      runId: RunId.of(each.id),
      attempts: each.attempts,
    }));
  }

  async recordedSince(
    since: Date,
    after: string | null,
    max: number,
  ): Promise<RecordedRuns> {
    const from = sortableTimeOf(since);
    const cursor = cursorOf(after, (key) => isSortableTime(key) && key >= from);
    const rows = await this.context.db
      .select({
        id: runUsage.runId,
        recordedAt: sortableTime(runUsage.recordedAt),
      })
      .from(runUsage)
      .innerJoin(
        run,
        and(eq(run.id, runUsage.runId), eq(run.attempt, runUsage.attempt)),
      )
      .where(
        and(
          gte(runUsage.recordedAt, since),
          cursor
            ? newerThan(runUsage.recordedAt, runUsage.runId, cursor)
            : undefined,
        ),
      )
      .orderBy(asc(runUsage.recordedAt), asc(runUsage.runId))
      .limit(max + 1);
    const page = pageOf(rows, max, (row) => ({
      key: row.recordedAt,
      id: row.id,
    }));

    return { runs: idsOf(page.items), next: page.next };
  }

  announce(
    runId: RunId,
    recordedAs: (recorded: RecordedUsage) => RecordedRunUsage,
  ): Promise<boolean> {
    return this.context.inTransaction(async () => {
      const found = await lockedRunRowOf(this.context, runId);
      const recorded =
        found &&
        firstOf(
          await this.context.db
            .select()
            .from(runUsage)
            .where(
              and(
                eq(runUsage.runId, runId.value),
                eq(runUsage.attempt, found.attempt),
              ),
            ),
        );

      if (!found || !recorded) {
        return false;
      }

      await this.events.dispatch([
        recordedAs({
          run: usingRunOf(runId, found),
          usage: storedUsageOf(recorded),
        }).announced(),
      ]);

      return true;
    });
  }

  private async keepTotals({
    run: { id },
    sessionTotals,
  }: RecordedRunUsage): Promise<void> {
    if (sessionTotals.size === 0) {
      return;
    }

    await this.context.db
      .insert(runSessionTotal)
      .values(
        [...sessionTotals].map(([session, total]) => ({
          runId: id.value,
          session,
          amount: total.amount,
          currency: total.currency,
        })),
      )
      .onConflictDoUpdate({
        target: [runSessionTotal.runId, runSessionTotal.session],
        set: {
          amount: sql`excluded.amount`,
          currency: sql`excluded.currency`,
        },
      });
  }

  private async forgetDue(runId: RunId): Promise<void> {
    await this.context.db
      .delete(runUsageDue)
      .where(eq(runUsageDue.runId, runId.value));
  }

  private recordEnded(
    runId: RunId,
    stored: (found: LockedRunRow) => Promise<void>,
  ): Promise<UsageRecording> {
    return this.context.inTransaction(async () => {
      const found = await lockedRunRowOf(this.context, runId);

      if (!found) {
        return 'unknown-run';
      }

      if (
        found.endedAt !== null &&
        !(await this.recordedFor(runId, found.attempt))
      ) {
        await stored(found);
      }

      await this.forgetDue(runId);

      return found.endedAt === null ? 'not-ended' : 'recorded';
    });
  }

  private dueOfRun() {
    return this.context.db
      .select({ runId: runUsageDue.runId })
      .from(runUsageDue)
      .where(eq(runUsageDue.runId, run.id));
  }

  private usageOfRun() {
    return this.context.db
      .select({ runId: runUsage.runId })
      .from(runUsage)
      .where(
        and(eq(runUsage.runId, run.id), eq(runUsage.attempt, run.attempt)),
      );
  }

  private async recordedFor(runId: RunId, attempt: number): Promise<boolean> {
    const found = await this.context.db
      .select({ runId: runUsage.runId })
      .from(runUsage)
      .where(
        and(eq(runUsage.runId, runId.value), eq(runUsage.attempt, attempt)),
      );

    return found.length > 0;
  }

  private async insert(recorded: RecordedRunUsage): Promise<void> {
    const inserted = await this.context.db
      .insert(runUsage)
      .values({
        runId: recorded.run.id.value,
        attempt: recorded.run.attempt.number,
        ...storedMeasuresOf(recorded.usage),
      })
      .onConflictDoNothing()
      .returning({ runId: runUsage.runId });
    const usageRecorded = recorded.recordedFirst(inserted.length > 0);

    if (usageRecorded) {
      await this.events.dispatch([usageRecorded]);
    }
  }
}
