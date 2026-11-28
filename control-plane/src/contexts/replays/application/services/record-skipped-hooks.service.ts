import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { SkippedHook } from '@replays/domain/value-objects/skipped-hook.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface SkippedHooksReceived {
  readonly runId: string;
  readonly attempt: number;
  readonly skipped: readonly {
    readonly hook: string;
    readonly because: string;
  }[];
}

export class RecordSkippedHooks {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async skipped(event: SkippedHooksReceived): Promise<void> {
    const run = RunId.of(event.runId);
    const skipped = event.skipped.map(({ hook, because }) =>
      SkippedHook.of(hook, because),
    );

    await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      () => this.replays.ranAs(run),
      (replay) => replay.skipHooks(run, event.attempt, skipped),
    );
  }
}
