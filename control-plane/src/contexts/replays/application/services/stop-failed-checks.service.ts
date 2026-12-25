import type { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class StopFailedChecks {
  constructor(
    private readonly checks: ReplayCheckRepository,
    private readonly replays: ReplayRepository,
    private readonly evaluations: CheckEvaluations,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  concluded(event: ReplayEntryConcluded): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const seen = await this.replays.find(event.replayId);
      const check = (await this.checks.ofSet(event.setId)).find(
        (each) => each.replayId?.equals(event.replayId) ?? false,
      );

      if (!seen?.isStoppable || !check || !(await this.fails(check))) {
        return;
      }

      // Evaluated again once no other can save the replay: it may have changed meanwhile.
      const replay = await this.replays.locked(event.replayId);

      if (replay?.isStoppable && (await this.fails(check))) {
        await this.replays.save(
          replay.stop(
            this.clock.now(),
            ChangeActor.spotlight(replay.workspaceId),
            'check-failed',
          ),
        );
      }
    });
  }

  private async fails(check: ReplayCheck): Promise<boolean> {
    const { evaluation } = await this.evaluations.toStop(check);

    return check.stopsItsReplayOn(evaluation.result);
  }
}
