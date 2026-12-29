import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { HostOutageLocksPort } from '@runners/application/ports/host-outage-locks.port';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import { sql } from 'drizzle-orm';

@Injectable()
export class DrizzleHostOutageLocks implements HostOutageLocksPort {
  constructor(private readonly context: DrizzleContext) {}

  holding<T>(source: CredentialSource, work: () => Promise<T>): Promise<T> {
    return this.context.inTransaction(async () => {
      await this.context.db.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`host-outage:${source.kind}:${source.id}`}, 0))`,
      );

      return work();
    });
  }
}
