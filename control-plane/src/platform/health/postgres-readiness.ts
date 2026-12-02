import type { OnApplicationShutdown } from '@nestjs/common';
import {
  READINESS_TIMEOUT_MS,
  type ReadinessCheck,
} from '@platform/health/readiness-checks';
import { guardConnections } from '@platform/persistence/dropped-connections';
import { Pool } from 'pg';

export class PostgresReadiness
  implements ReadinessCheck, OnApplicationShutdown
{
  readonly name = 'postgres';

  private readonly pool: Pool;

  constructor(connectionString: string) {
    // The next check reports a dropped connection, so the drop itself is not logged.
    this.pool = guardConnections(
      new Pool({
        connectionString,
        max: 1,
        connectionTimeoutMillis: READINESS_TIMEOUT_MS,
        query_timeout: READINESS_TIMEOUT_MS,
      }),
      () => undefined,
    );
  }

  async check(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  onApplicationShutdown(): Promise<void> {
    return this.pool.end();
  }
}
