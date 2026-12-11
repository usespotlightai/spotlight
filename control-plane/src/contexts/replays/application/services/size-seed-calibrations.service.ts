import { reviseReplay } from '@replays/application/services/replay-revisions';
import type { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import type { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  replayRunPricesOf,
  seedCalibrationTasks,
} from '@replays/domain/services/comparable-sample';
import type { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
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
    private readonly clock: ClockPort,
  ) {}

  async entryConcluded(event: ReplayEntryConcluded): Promise<void> {
    const seen = await this.replays.find(event.replayId);
    const searchId = seen?.searchId;

    if (!seen?.calibration || !seen.isDispatching || !searchId) {
      return;
    }

    await reviseReplay(
      this.replays,
      this.transaction,
      this.clock,
      () => this.replays.find(seen.id),
      async (replay) => {
        const search = await this.searches.locked(searchId);
        const set = search ? await this.sets.find(search.setId) : null;
        const prices =
          search && replayRunPricesOf(replay, search.budget.ceiling.currency);

        if (!search?.seed.replay.is(replay.id) || !set || !prices) {
          return replay;
        }

        const tasks = seedCalibrationTasks(
          replay.taskOrder,
          set.entries,
          await this.uncorrected.among(set.runs),
          this.standard.minTasks,
        );
        const sized =
          tasks === null ? search : search.seedSizedFor(prices, tasks);
        const raised =
          sized === search ? replay : replay.raisedTo(sized.seedCeiling);

        if (raised !== replay) {
          await this.searches.save(sized);
        }

        return raised;
      },
    );
  }
}
