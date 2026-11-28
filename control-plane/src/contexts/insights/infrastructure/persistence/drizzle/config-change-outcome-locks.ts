import type { ConfigChangeOutcomeLocksPort } from '@insights/application/ports/config-change-outcome-locks.port';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { sql } from 'drizzle-orm';

@Injectable()
export class DrizzleConfigChangeOutcomeLocks implements ConfigChangeOutcomeLocksPort {
  constructor(private readonly context: DrizzleContext) {}

  atStation<T>(stationId: StationId, work: () => Promise<T>): Promise<T> {
    return this.locked(`config-change-outcome:${stationId.value}`, work);
  }

  atPullRequest<T>(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.locked(
      `config-change-outcome-comment:${workspaceId.value}:${pullRequest.value}`,
      work,
    );
  }

  private locked<T>(key: string, work: () => Promise<T>): Promise<T> {
    return this.context.inTransaction(async () => {
      await this.context.db.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
      );

      return work();
    });
  }
}
