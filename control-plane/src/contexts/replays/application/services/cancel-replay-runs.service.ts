import type { ReplayRunDispatching } from '@replays/application/services/replay-run-dispatch.service';
import type { ReplayRunOwner } from '@replays/domain/aggregates/replay-run-decision.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import type { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class CancelReplayRuns {
  constructor(private readonly replayRuns: ReplayRunDispatching) {}

  stopped(event: ReplayStopped | ReplayDeleted): Promise<void> {
    return this.cancel(event.runs, event);
  }

  ofReplay(replay: Replay, runs = replay.runsToCancel): Promise<void> {
    const { id: replayId, workspaceId, teamId } = replay;

    return this.cancel(runs, { replayId, workspaceId, teamId });
  }

  ceilingReached(runs: readonly RunId[]): Promise<void> {
    return this.replayRuns.cancelQueued(runs);
  }

  private async cancel(
    runs: readonly RunId[],
    { workspaceId, teamId, replayId }: ReplayRunOwner,
  ): Promise<void> {
    for (const run of runs) {
      await this.replayRuns.cancel(
        run,
        { workspaceId, teamId, replayId },
        false,
      );
    }
  }
}
