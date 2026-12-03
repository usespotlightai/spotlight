import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import {
  EntryMeasures,
  type TokenCounts,
} from '@replays/domain/value-objects/entry-measures.vo';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

interface CostReceived {
  readonly amount: number;
  readonly currency: string;
}

interface MeasuredReplayRunUsage {
  readonly known: true;
  readonly ms: number | null;
  readonly steps: number;
  readonly errors: number;
  readonly changedLines: number;
  readonly harnessCost: number | null;
  readonly harnessCurrency: string | null;
  readonly tokens: TokenCounts;
  readonly metered: {
    readonly calls: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cost: CostReceived | null;
  };
  readonly spent: {
    readonly costs: readonly CostReceived[];
    readonly unpricedCalls: number;
  };
}

export interface ReplayRunUsageReceived {
  readonly runId: string;
  readonly usage: MeasuredReplayRunUsage | { readonly known: false };
}

const UNKNOWN_MEASURES = EntryMeasures.of({
  ms: null,
  steps: null,
  errors: null,
  changedLines: null,
  harnessCost: null,
  metered: MeteredUse.NONE,
  runSpent: ModelSpent.of([], 1),
  tokens: { input: null, output: null, cacheRead: null, cacheWrite: null },
});

const measuresOf = (usage: MeasuredReplayRunUsage): EntryMeasures => {
  const { harnessCost, harnessCurrency, metered } = usage;

  return EntryMeasures.of({
    ms: usage.ms,
    steps: usage.steps,
    errors: usage.errors,
    changedLines: usage.changedLines,
    harnessCost:
      harnessCost !== null && nonEmpty(harnessCurrency)
        ? Money.of(harnessCost, harnessCurrency)
        : null,
    metered: MeteredUse.of({
      calls: metered.calls,
      inputTokens: metered.inputTokens,
      outputTokens: metered.outputTokens,
      cost:
        metered.cost && Money.of(metered.cost.amount, metered.cost.currency),
    }),
    runSpent: ModelSpent.of(
      usage.spent.costs.map((each) => Money.of(each.amount, each.currency)),
      usage.spent.unpricedCalls,
    ),
    tokens: usage.tokens,
  });
};

export class RecordReplayRunUsage {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async usageRecorded(event: ReplayRunUsageReceived): Promise<void> {
    const run = RunId.of(event.runId);
    const measures = event.usage.known
      ? measuresOf(event.usage)
      : UNKNOWN_MEASURES;

    await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      () => this.replays.ranAs(run),
      (replay) => replay.measure(run, measures, this.clock.now()),
    );
  }
}
