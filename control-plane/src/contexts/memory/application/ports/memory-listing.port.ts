import type { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import type { MemoryKind } from '@memory/domain/value-objects/memory-kind';
import type { MemoryStatus } from '@memory/domain/value-objects/memory-status';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const MEMORY_LISTING = Symbol('MEMORY_LISTING');

export interface MemoryCriteria {
  readonly status: MemoryStatus;
  readonly kind: MemoryKind | null;
  readonly lineId: LineId | null;
  readonly stationId: StationId | null;
  readonly repository: Repository | null;
  readonly path: string | null;
  // Only the memories whose text holds each word.
  readonly search: SearchWords | null;
  // At most this many, the latest first; null for as many as the reader lists.
  readonly limit: number | null;
}

export interface MemoryListingPort {
  listed(
    teamId: TeamId,
    criteria: MemoryCriteria,
  ): Promise<readonly MemoryId[]>;
}
