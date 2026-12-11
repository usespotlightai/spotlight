import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  replayRunPricesOf,
  seedCalibrationTasks,
} from '@replays/domain/services/comparable-sample';
import { calibrationOrderOf } from '@replays/domain/services/replay-calibration';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';

// As a calibrating seed prices its own runs, sizes its ceiling to the calibration it replays, within the search's ceiling.
export class SizeSeedCalibrations {
  constructor(
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly sets: ReplaySetRepository,
    private readonly uncorrected: Pick<UncorrectedRuns, 'among'>,
    private readonly standard: Pick<CalibrationStandard, 'minTasks'>,
    private readonly transaction: TransactionPort,
  ) {}

  async entryConcluded(event: ReplayEntryConcluded): Promise<void> {
    const seen = await this.replays.find(event.replayId);
    const searchId = seen?.searchId;

    if (!seen?.calibration || !seen.isDispatching || !searchId) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(searchId);
      const replay = await this.replays.find(seen.id);
      const set = search ? await this.sets.find(search.setId) : null;

      if (!search?.seed.replay.is(seen.id) || !replay || !set) {
        return;
      }

      const prices = replayRunPricesOf(replay, search.budget.ceiling.currency);

      if (!prices) {
        return;
      }

      const originals = await this.uncorrected.among(set.runs);
      const order = search.firstTasksOf(
        replay.id,
        calibrationOrderOf(set.entries, originals),
      );
      const ceiling = search.seedCalibrationCeiling(
        prices,
        seedCalibrationTasks(
          order,
          set.entries,
          originals,
          this.standard.minTasks,
        ),
      );

      if (!ceiling) {
        return;
      }

      await this.searches.save(search.seedSizedTo(ceiling));
      await this.replays.save(replay.raisedTo(ceiling));
    });
  }
}
