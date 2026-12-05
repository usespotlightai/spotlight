import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { QueuedPlacementsPort } from '@runs/application/ports/queued-placements.port';
import { waitsForAnyRunnerAt } from '@runs/domain/value-objects/run-waiting';
import { placementFrom } from '@runs/infrastructure/persistence/drizzle/run-row.persistence';
import { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleQueuedPlacements implements QueuedPlacementsPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async unclaimedIn(
    workspaceId: WorkspaceId,
    now: Date,
  ): Promise<readonly RunnerPlacement[]> {
    const rows = await this.db
      .select({
        placement: run.placement,
        placementImage: run.placementImage,
        workingCopies: run.workingCopies,
        workingCopyStore: run.workingCopyStore,
        state: run.state,
        claimableFrom: run.claimableFrom,
        reservedUntil: run.reservedUntil,
      })
      .from(run)
      .where(
        and(eq(run.workspaceId, workspaceId.value), eq(run.state, 'queued')),
      );

    return rows
      .filter((row) => waitsForAnyRunnerAt(row, now))
      .map(placementFrom);
  }
}
