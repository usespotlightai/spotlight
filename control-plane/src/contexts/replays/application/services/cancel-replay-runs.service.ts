import type { ReplayRunDispatching } from '@replays/application/services/replay-run-dispatch.service';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import type { ReplayStopped } from '@replays/domain/events/replay-stopped.event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class CancelReplayRuns {
  constructor(private readonly replayRuns: ReplayRunDispatching) {}

  async stopped(
    event: Omit<ReplayStopped | ReplayDeleted, 'kind'>,
  ): Promise<void> {
    const owner = {
      workspaceId: event.workspaceId,
      teamId: event.teamId,
      replayId: event.replayId,
    };

    for (const run of event.runs) {
      await this.replayRuns.cancel(run, owner, false);
    }
  }

  leftBy(replay: Replay): Promise<void> {
    const { id: replayId, workspaceId, teamId, runsToCancel: runs } = replay;

    return this.stopped({ replayId, workspaceId, teamId, runs });
  }

  ceilingReached(runs: readonly RunId[]): Promise<void> {
    return this.replayRuns.cancelQueued(runs);
  }
}
