import type { StationReferenceLocksPort } from '@lines/application/ports/station-reference-locks.port';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { sql } from 'drizzle-orm';

@Injectable()
export class DrizzleStationReferenceLocks implements StationReferenceLocksPort {
  constructor(private readonly context: DrizzleContext) {}

  async lock(teamId: TeamId): Promise<void> {
    if (!this.context.transacting) {
      throw new Error('A lock on what stations name needs a transaction');
    }

    await this.context.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`station-references:${teamId.value}`}, 0))`,
    );
  }
}
