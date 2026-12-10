import type { MemoryDto } from '@memory/application/dto/memory.dto';
import type { MemoryUsesPort } from '@memory/application/ports/memory-uses.port';
import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';

export class MemoryViews {
  constructor(
    private readonly uses: MemoryUsesPort,
    private readonly sets: MemorySetRepository,
  ) {}

  async of(memories: readonly StandingMemory[]): Promise<MemoryDto[]> {
    const runs = await this.uses.runsUsing(
      memories.map((each) => each.revisionId),
    );
    const sets = new Map(
      (
        await this.sets.withIds([
          ...new Map(
            memories
              .filter((each) => each.stoodUntil === null)
              .map((each) => [each.setId.value, each.setId]),
          ).values(),
        ])
      ).map((each) => [each.id.value, each]),
    );

    return memories.map((memory) => {
      const set: MemorySet | null =
        memory.stoodUntil === null
          ? (sets.get(memory.setId.value) ?? null)
          : null;

      return {
        revisionId: memory.revisionId.value,
        setId: memory.setId.value,
        key: memory.key.value,
        body: memory.body.value,
        content: memory.content,
        scope: memory.scope.level,
        repository: memory.scope.repository?.value ?? null,
        paths: memory.scope.paths.map((each) => each.value),
        file: set?.source
          ? {
              repository: set.source.repository.value,
              path: set.source.fileOf(memory.key.name.value),
            }
          : null,
        writable: set?.writable ?? false,
        stoodFrom: memory.stoodFrom.toISOString(),
        stoodUntil: memory.stoodUntil?.toISOString() ?? null,
        runs: runs.get(memory.revisionId.value) ?? 0,
      };
    });
  }
}
