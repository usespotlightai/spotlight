import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  MeasuredRunUsageFacts,
  RunUsageFacts,
  RunUsageReaderPort,
} from '@runs/application/ports/run-usage-reader.port';
import { Money } from '@runs/domain/value-objects/money.vo';
import { RunSpend } from '@runs/domain/value-objects/run-spend.vo';
import {
  type RunUsageMetered,
  type RunUsageSpent,
  run,
  runUsage,
} from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { and, eq, inArray } from 'drizzle-orm';

export const recordedSpendOf = (row: {
  harnessCost: number | null;
  harnessCurrency: string | null;
  metered: RunUsageMetered;
}): RunSpend =>
  RunSpend.of({
    harness: Money.maybe(row.harnessCost, row.harnessCurrency),
    metered: ModelUsage.rehydrate(row.metered),
  });

const unmeasured = (): InconsistentStateError =>
  new InconsistentStateError(
    'run usage',
    'is neither measured nor unknown for a reason',
  );

const factsOf = (money: Money | null): MeasuredRunUsageFacts['totalCost'] =>
  money && { amount: money.amount, currency: money.currency };

const costsOf = (
  spend: RunSpend,
): Pick<MeasuredRunUsageFacts, 'totalCost' | 'meteredCost'> => ({
  totalCost: factsOf(spend.totalCost),
  meteredCost: factsOf(spend.meteredCost),
});

const distinctIds = (runIds: readonly RunId[]): string[] => [
  ...new Set(runIds.map((each) => each.value)),
];

export const recordedAgentSpendOf = (row: {
  spent: RunUsageSpent | null;
  harnessCost: number | null;
  harnessCurrency: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
}): MeasuredRunUsageFacts['spent'] => {
  if (row.spent) {
    return {
      costs: row.spent.costs.map((each) => ({
        amount: each.amount,
        currency: each.currency,
      })),
      unpricedCalls: row.spent.unpriced,
    };
  }

  const harness = factsOf(Money.maybe(row.harnessCost, row.harnessCurrency));
  const called = [
    row.inputTokens,
    row.outputTokens,
    row.cacheReadTokens,
    row.cacheWriteTokens,
  ].some((each) => each !== null);

  return harness
    ? { costs: [harness], unpricedCalls: 0 }
    : { costs: [], unpricedCalls: called ? 1 : 0 };
};

type UsageRow = Omit<
  typeof runUsage.$inferSelect,
  'attempt' | 'tools' | 'recordedAt'
>;

const factsOfRow = (row: UsageRow): RunUsageFacts => {
  if (row.unknownBecause !== null) {
    return { known: false, reason: row.unknownBecause };
  }

  const { steps, errors, changedLines, metered } = row;

  if (steps === null || errors === null || changedLines === null || !metered) {
    throw unmeasured();
  }

  return {
    known: true,
    ms: row.ms,
    steps,
    errors,
    changedLines,
    contextTokens: row.contextTokens,
    contextWindow: row.contextWindow,
    contextOverflowed: row.contextOverflowed,
    ...costsOf(recordedSpendOf({ ...row, metered })),
    spent: recordedAgentSpendOf(row),
    tokens: {
      input: row.inputTokens,
      output: row.outputTokens,
      cacheRead: row.cacheReadTokens,
      cacheWrite: row.cacheWriteTokens,
    },
  };
};

@Injectable()
export class DrizzleRunUsagesReader implements RunUsageReaderPort {
  constructor(private readonly context: DrizzleContext) {}

  async forRuns(runIds: readonly RunId[]): Promise<Map<string, RunUsageFacts>> {
    const ids = distinctIds(runIds);

    if (ids.length === 0) {
      return new Map();
    }

    const rows = await this.context.db
      .select({
        runId: runUsage.runId,
        ms: runUsage.ms,
        steps: runUsage.steps,
        errors: runUsage.errors,
        changedLines: runUsage.changedLines,
        contextTokens: runUsage.contextTokens,
        contextWindow: runUsage.contextWindow,
        contextOverflowed: runUsage.contextOverflowed,
        inputTokens: runUsage.inputTokens,
        outputTokens: runUsage.outputTokens,
        cacheReadTokens: runUsage.cacheReadTokens,
        cacheWriteTokens: runUsage.cacheWriteTokens,
        harnessCost: runUsage.harnessCost,
        harnessCurrency: runUsage.harnessCurrency,
        metered: runUsage.metered,
        spent: runUsage.spent,
        unknownBecause: runUsage.unknownBecause,
      })
      .from(runUsage)
      .innerJoin(
        run,
        and(eq(run.id, runUsage.runId), eq(run.attempt, runUsage.attempt)),
      )
      .where(inArray(runUsage.runId, ids));

    return new Map(
      rows.map((each): [string, RunUsageFacts] => [
        each.runId,
        factsOfRow(each),
      ]),
    );
  }
}
