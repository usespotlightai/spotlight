import type { MemorySource } from '@memory/domain/value-objects/memory-source';

export type MemoryCitation =
  | {
      readonly from: Extract<MemorySource, 'person'>;
      readonly notes: readonly number[];
    }
  | {
      readonly from: Extract<MemorySource, 'run'>;
      readonly steps: readonly number[];
    };
