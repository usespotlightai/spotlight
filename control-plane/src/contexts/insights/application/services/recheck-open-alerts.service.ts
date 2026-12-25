import type { OpenAlertStationsPort } from '@insights/application/ports/open-alert-stations.port';
import type { WatchStations } from '@insights/application/services/watch-stations.service';
import type { WatchedStation } from '@insights/domain/aggregates/station-alert-state.aggregate';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

const AT_ONCE = 100;

const EVERY_MS = 60 * 60_000;

const AGAIN_AFTER_MS = 60_000;

// A check of a removed station or rule can be lost, and nothing checks a removed station again. So each station with an open alert is judged again now and then, as after any run: an alert on a rule that is still there can open or end too.
export class RecheckOpenAlerts implements PendingJobsPort {
  readonly name = 'Rechecking open station alerts';

  // The last station this pass is done with, or null before the first.
  #after: StationId | null = null;
  #notBefore = 0;

  constructor(
    private readonly stations: OpenAlertStationsPort,
    private readonly watching: WatchStations,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // One page, so that a long pass holds up neither the other jobs nor a shutdown.
  async processDue(): Promise<void> {
    if (this.clock.now().getTime() < this.#notBefore) {
      return;
    }

    try {
      const page = await this.stations.page(this.#after, AT_ONCE);

      for (const station of page) {
        await this.recheck(station);
        this.#after = station.stationId;
      }

      if (page.length < AT_ONCE) {
        this.#after = null;
        this.wait(EVERY_MS);
      }
    } catch (error) {
      // Goes on from the station it came to.
      this.wait(AGAIN_AFTER_MS);
      this.logger.warn(
        { err: error },
        'Stopped rechecking open station alerts; it goes on in a minute',
      );
    }
  }

  private async recheck(station: WatchedStation): Promise<void> {
    try {
      await this.watching.recheck(station);
    } catch (error) {
      // When the database is gone, this fails too, and says nothing about the station.
      await this.stations.page(null, 1);
      this.logger.error(
        { stationId: station.stationId.value, err: error },
        'Could not recheck the open alerts of a station',
      );
    }
  }

  private wait(ms: number): void {
    this.#notBefore = this.clock.now().getTime() + ms;
  }
}
