import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { PlaceKeys } from '@memory/domain/value-objects/memory-set-place.vo';
import type { SentFolder } from '@memory/domain/value-objects/memory-set-source.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const MEMORY_SETS = Symbol('MEMORY_SETS');

export interface MemorySetRepository {
  withId(id: MemorySetId): Promise<MemorySet | null>;

  withIds(ids: readonly MemorySetId[]): Promise<readonly MemorySet[]>;

  at(teamId: TeamId, keys: PlaceKeys): Promise<MemorySet | null>;

  ofTeam(teamId: TeamId): Promise<readonly MemorySet[]>;

  /** The memory sets of the workspace, of any team, that send this folder. */
  sending(folder: SentFolder): Promise<readonly MemorySet[]>;

  save(set: MemorySet): Promise<void>;
}
