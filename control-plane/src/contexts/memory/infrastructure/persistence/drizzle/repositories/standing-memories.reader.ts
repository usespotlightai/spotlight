import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { memoryRevision } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import {
  standingAsOf,
  standingMemoryOf,
} from '@memory/infrastructure/persistence/drizzle/standing-memory-rows';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';

@Injectable()
export class DrizzleStandingMemories implements StandingMemoriesPort {
  constructor(private readonly context: DrizzleContext) {}

  async ofTeam(
    teamId: TeamId,
    asOf: Date | null,
  ): Promise<readonly StandingMemory[]> {
    return (
      await this.context.db
        .select()
        .from(memoryRevision)
        .where(and(eq(memoryRevision.teamId, teamId.value), standingAsOf(asOf)))
        .orderBy(
          asc(memoryRevision.lineKey),
          asc(memoryRevision.stationKey),
          asc(memoryRevision.name),
        )
    ).map(standingMemoryOf);
  }

  async atStation(
    teamId: TeamId,
    lineId: LineId,
    stationId: StationId,
  ): Promise<readonly StandingMemory[]> {
    return (
      await this.context.db
        .select()
        .from(memoryRevision)
        .where(
          and(
            eq(memoryRevision.teamId, teamId.value),
            standingAsOf(null),
            or(
              isNull(memoryRevision.lineId),
              eq(memoryRevision.lineId, lineId.value),
            ),
            or(
              isNull(memoryRevision.stationId),
              eq(memoryRevision.stationId, stationId.value),
            ),
          ),
        )
    ).map(standingMemoryOf);
  }

  async withKeys(
    teamId: TeamId,
    keys: readonly MemoryKey[],
    asOf: Date | null,
  ): Promise<readonly StandingMemory[]> {
    if (keys.length === 0) {
      return [];
    }

    return (
      await this.context.db
        .select()
        .from(memoryRevision)
        .where(
          and(
            eq(memoryRevision.teamId, teamId.value),
            standingAsOf(asOf),
            or(
              ...keys.map((key) =>
                and(
                  key.line === null
                    ? isNull(memoryRevision.lineKey)
                    : eq(memoryRevision.lineKey, key.line),
                  key.station === null
                    ? isNull(memoryRevision.stationKey)
                    : eq(memoryRevision.stationKey, key.station),
                  eq(memoryRevision.name, key.name.value),
                ),
              ),
            ),
          ),
        )
    ).map(standingMemoryOf);
  }

  async withRevisions(
    revisions: readonly MemoryRevisionId[],
  ): Promise<readonly StandingMemory[]> {
    if (revisions.length === 0) {
      return [];
    }

    return (
      await this.context.db
        .select()
        .from(memoryRevision)
        .where(
          inArray(
            memoryRevision.id,
            revisions.map((each) => each.value),
          ),
        )
    ).map(standingMemoryOf);
  }
}
