import type { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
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
    private readonly replays: ReplayRepository,
    private readonly evaluations: CheckEvaluations,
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

  // Locks the check before its replay, as the starts of both its replay and its baseline do, so neither starts any more unless it has by then. A baseline that has started goes on, for a later check to measure against. Each check in a transaction of its own, so it never holds one while it waits for another.
  private stop(id: ReplayCheckId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const check = await this.checks.locked(id);

      if (!check) {
        return;
      }

      await this.replays.lockedMany(check.replayId ? [check.replayId] : []);

      const { evaluation, replay, baseline } =
        await this.evaluations.toStop(check);
      const at = this.clock.now();
      const replaced = check.replaced(
        { result: evaluation.result, replay, baseline },
        at,
      );

      if (replaced.replay) {
        await this.replays.save(
          replaced.replay.stop(
            at,
            ChangeActor.spotlight(check.workspaceId),
            'superseded',
          ),
        );
      }
      if (replaced.check !== check) {
        await this.checks.save(replaced.check);
      }
    });
  }
}
