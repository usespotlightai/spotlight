import { MEMORY_SCOPE_LEVELS } from '@memory/domain/value-objects/memory-scope-level';

export const MEMORY_SCOPE_NAMES = MEMORY_SCOPE_LEVELS;

/** Where a memory's file sits in the repository its set sends it from. */
export interface MemoryFilePlaceDto {
  readonly repository: string;
  readonly path: string;
}

/** A memory file as it stands, or stood: the revision of its text and where it applies. */
export interface MemoryDto {
  readonly revisionId: string;
  readonly setId: string;
  readonly key: string;
  readonly body: string;
  readonly content: string;
  readonly scope: string;
  readonly repository: string | null;
  readonly paths: readonly string[];
  readonly file: MemoryFilePlaceDto | null;
  readonly writable: boolean;
  readonly stoodFrom: string;
  readonly stoodUntil: string | null;
  readonly runs: number;
}
