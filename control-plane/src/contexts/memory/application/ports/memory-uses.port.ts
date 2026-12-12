import type { MemoryUses } from '@memory/domain/entities/memory-uses.entity';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { MemoryUse } from '@memory/domain/value-objects/memory-use';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const MEMORY_USES = Symbol('MEMORY_USES');

export interface MemoryUsesPort {
  record(uses: MemoryUses): Promise<void>;

  usedBy(
    runId: RunId,
    vias: readonly MemoryUse[],
  ): Promise<readonly MemoryRevisionId[]>;

  runsUsing(
    revisions: readonly MemoryRevisionId[],
    vias?: readonly MemoryUse[],
  ): Promise<ReadonlyMap<string, number>>;

  lastUsed(
    revisions: readonly MemoryRevisionId[],
  ): Promise<ReadonlyMap<string, Date>>;
}
