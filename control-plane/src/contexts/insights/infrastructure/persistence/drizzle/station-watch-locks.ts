import type { StationWatchLocksPort } from '@insights/application/ports/station-watch-locks.port';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { sql } from 'drizzle-orm';

@Injectable()
export class DrizzleStationWatchLocks implements StationWatchLocksPort {
  constructor(private readonly context: DrizzleContext) {}

  async hold(stationId: StationId): Promise<void> {
    if (!this.context.transacting) {
      throw new Error('A lock on a watched station needs a transaction');
    }

    await this.context.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`insights-station-watch:${stationId.value}`}, 0))`,
    );
  }
}
