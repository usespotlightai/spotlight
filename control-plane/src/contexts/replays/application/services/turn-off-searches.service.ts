import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { searchesAreOff } from '@replays/domain/value-objects/search-policy.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export class TurnOffSearches {
  constructor(
    private readonly searches: SearchRepository,
    private readonly configs: StationConfigs,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async lineChanged(lineId: LineId): Promise<void> {
    for (const each of await this.searches.runningReplays({ lineId })) {
      const live = await this.configs.live(lineId, each.station.stationId);

      if (!searchesAreOff(live)) {
        continue;
      }

      await this.transaction.inTransaction(async () => {
        const locked = await this.searches.locked(each.id);

        if (locked?.runsReplays) {
          await this.searches.save(locked.turnOff(this.clock.now()));
        }
      });
    }
  }
}
