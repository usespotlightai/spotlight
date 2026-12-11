import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { SearchRunDispatching } from '@replays/application/services/search-run-dispatch.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class CancelSearch {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly searchRuns: SearchRunDispatching,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  ended(event: SearchEnded): Promise<void> {
    return this.cancelled(event.runToCancel, event.stopping);
  }

  async cancelled(
    runToCancel: RunId | null,
    stopping: readonly ReplayId[],
  ): Promise<void> {
    if (runToCancel) {
      await this.searchRuns.cancelSearchRun(runToCancel);
    }

    for (const replayId of stopping) {
      await this.stop(replayId);
    }
  }

  async leftOver(search: Search, replays: readonly Replay[]): Promise<void> {
    if (search.runsReplays) {
      return;
    }

    for (const replay of replays) {
      if (replay.isStoppable && !search.keepsReplay(replay.id)) {
        await this.stop(replay.id);
      }
    }
  }

  private async stop(replayId: ReplayId): Promise<void> {
    await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      () => this.replays.find(replayId),
      (replay) =>
        replay.isStoppable
          ? replay.stop(
              this.clock.now(),
              ChangeActor.spotlight(replay.workspaceId),
              'search-ended',
            )
          : replay,
    );
  }
}
