import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const STANDING_MEMORIES = Symbol('STANDING_MEMORIES');

/** The revisions of a team's memory files, as they stand now or stood at a time. */
export interface StandingMemoriesPort {
  ofTeam(teamId: TeamId, asOf: Date | null): Promise<readonly StandingMemory[]>;

  /** The memories that stand now for the team, its line, or its station there. */
  atStation(
    teamId: TeamId,
    lineId: LineId,
    stationId: StationId,
  ): Promise<readonly StandingMemory[]>;

  withKeys(
    teamId: TeamId,
    keys: readonly MemoryKey[],
    asOf: Date | null,
  ): Promise<readonly StandingMemory[]>;

  withRevisions(
    revisions: readonly MemoryRevisionId[],
  ): Promise<readonly StandingMemory[]>;
}
