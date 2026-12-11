import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { outpricedPlanOf } from '@replays/domain/services/calibration-stop';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

// Stops a calibration a person started once its runs cost well above its plan's price, before it spends the rest (R11-P3-16).
export class StopMispricedCalibrations {
  constructor(
    private readonly replays: ReplayRepository,
    private readonly standard: Pick<CalibrationStandard, 'minTasks'>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async entryConcluded(event: ReplayEntryConcluded): Promise<void> {
    const seen = await this.replays.find(event.replayId);

    if (!seen?.isStoppable || !outpricedPlanOf(seen, this.standard.minTasks)) {
      return;
    }

    await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      () => this.replays.find(seen.id),
      (replay) =>
        replay.isStoppable && outpricedPlanOf(replay, this.standard.minTasks)
          ? replay.stop(
              this.clock.now(),
              ChangeActor.spotlight(replay.workspaceId),
              'mispriced',
            )
          : replay,
    );
  }
}
