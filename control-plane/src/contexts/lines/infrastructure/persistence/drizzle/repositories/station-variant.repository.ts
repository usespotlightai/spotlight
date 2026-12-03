import { StationVariant } from '@lines/domain/aggregates/station-variant.aggregate';
import type { StationVariantRepository } from '@lines/domain/repositories/station-variant.repository';
import { stationVariant } from '@lines/infrastructure/persistence/drizzle/schemas/station-variant.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleStationVariantRepository implements StationVariantRepository {
  constructor(private readonly context: DrizzleContext) {}

  async atStation(stationId: StationId): Promise<StationVariant | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(stationVariant)
        .where(eq(stationVariant.stationId, stationId.value)),
    );

    return row
      ? StationVariant.rehydrate({
          id: row.id,
          workspaceId: WorkspaceId.of(row.workspaceId),
          lineId: LineId.of(row.lineId),
          stationId: StationId.of(row.stationId),
          block: row.block,
          share: row.share,
          openedAt: row.openedAt,
          endsAt: row.endsAt,
          version: row.version,
        })
      : null;
  }

  async add(variant: StationVariant): Promise<boolean> {
    return this.context.inTransaction(async () => {
      const ended = await this.atStation(variant.stationId);

      if (ended && !ended.runsAt(variant.openedAt)) {
        await this.remove(ended);
      }

      const added = await this.context.db
        .insert(stationVariant)
        .values({
          stationId: variant.stationId.value,
          id: variant.id,
          workspaceId: variant.workspaceId.value,
          lineId: variant.lineId.value,
          block: variant.block,
          share: variant.share,
          openedAt: variant.openedAt,
          endsAt: variant.endsAt,
          version: variant.version,
        })
        .onConflictDoNothing()
        .returning({ id: stationVariant.id });

      return added.length > 0;
    });
  }

  async remove(variant: StationVariant): Promise<void> {
    await this.context.db
      .delete(stationVariant)
      .where(
        and(
          eq(stationVariant.stationId, variant.stationId.value),
          eq(stationVariant.id, variant.id),
          eq(stationVariant.version, variant.version),
        ),
      );
  }
}
