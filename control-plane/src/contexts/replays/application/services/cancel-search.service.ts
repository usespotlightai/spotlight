import type { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { SearchRunDispatching } from '@replays/application/services/search-run-dispatch.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import type { SearchGateSettled } from '@replays/domain/events/search-gate-settled.event';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class CancelSearch {
  constructor(
    private readonly searches: Pick<SearchRepository, 'find'>,
    private readonly replays: ReplayRepository,
    private readonly searchRuns: SearchRunDispatching,
    private readonly cancellingRuns: Pick<CancelReplayRuns, 'ofReplay'>,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  // The event names the replays that still ran. One at its ceiling had ended, but its runs may go on.
  async ended(event: SearchEnded): Promise<void> {
    await this.cancelled(event.runToCancel, event.stopping);

    const search = await this.searches.find(event.searchId);

    if (search?.wantedNoMore) {
      await this.leftOver(search, await this.replays.ofSearch(search.id));
    }
  }

  // A gate that was stopped may still have replays to cancel.
  async gateSettled(event: SearchGateSettled): Promise<void> {
    const search = await this.searches.find(event.searchId);

    if (search) {
      await this.leftOver(search, await this.replays.ofSearch(search.id));
    }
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
      } else {
        await this.cancellingRuns.ofReplay(
          replay,
          replay.runsToCancelIn(search),
        );
      }
    }
  }

  // The news of the stop cancels its runs too, but may wait behind much other news.
  private async stop(replayId: ReplayId): Promise<void> {
    const stopped = await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      () => this.replays.locked(replayId),
      (replay) =>
        replay.isStoppable
          ? replay.stop(
              this.clock.now(),
              ChangeActor.spotlight(replay.workspaceId),
              'search-ended',
            )
          : replay,
    );

    if (stopped) {
      await this.cancellingRuns.ofReplay(stopped);
    }
  }
}
