import type { StoppingChecks } from '@replays/application/services/stopping-checks.service';
import type { ReplayCheckStarted } from '@replays/domain/events/replay-check-started.event';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class StopSupersededChecks {
  constructor(
    private readonly checks: ReplayCheckRepository,
    private readonly replays: Pick<ReplayRepository, 'save'>,
    private readonly stopping: StoppingChecks,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async started(event: ReplayCheckStarted): Promise<void> {
    const check = await this.checks.find(event.checkId);
    const pullRequest = check?.ref.pullRequest ?? null;

    if (!check || pullRequest === null) {
      return;
    }

    const ofPullRequest = await this.checks.ofPullRequest(
      check.station.stationId,
      pullRequest,
    );

    for (const earlier of ofPullRequest) {
      if (check.supersedes(earlier)) {
        await this.stop(earlier.id);
      }
    }
  }

  // Each in a transaction of its own, so it never holds one check while it waits for another. The later check keeps a baseline it can measure against.
  private stop(id: ReplayCheckId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const found = await this.stopping.locked(id);

      if (!found) {
        return;
      }

      const { check, stopping } = found;

      for (const replay of check.replaysStoppingWith(stopping).replays) {
        await this.replays.save(
          replay.stop(
            this.clock.now(),
            ChangeActor.spotlight(replay.workspaceId),
            'superseded',
          ),
        );
      }
    });
  }
}
