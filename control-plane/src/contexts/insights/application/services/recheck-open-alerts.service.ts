import type { WatchStations } from '@insights/application/services/watch-stations.service';
import type { StationAlertStateRepository } from '@insights/domain/repositories/station-alert-state.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const AT_ONCE = 100;

const EVERY_MS = 60 * 60_000;

// An alert can be open on a rule or a station that is gone, where no run and no change of the line will ever end it.
export class RecheckOpenAlerts implements PendingJobsPort {
  readonly name = 'Rechecking open station alerts';

  #checkedAt: number | null = null;

  constructor(
    private readonly alertStates: StationAlertStateRepository,
    private readonly watching: WatchStations,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async processDue(): Promise<void> {
    const now = this.clock.now().getTime();

    if (this.#checkedAt !== null && now - this.#checkedAt < EVERY_MS) {
      return;
    }

    this.#checkedAt = now;
    let after: StationId | null = null;

    for (;;) {
      const stations = await this.alertStates.withOpenAlerts(after, AT_ONCE);

      for (const { station } of stations) {
        try {
          await this.watching.recheck(station);
        } catch (error) {
          this.logger.warn(
            { stationId: station.stationId.value, err: error },
            'Could not recheck the open alerts of a station',
          );
        }
      }

      after = stations[stations.length - 1]?.station.stationId ?? null;

      if (stations.length < AT_ONCE) {
        return;
      }
    }
  }
}
