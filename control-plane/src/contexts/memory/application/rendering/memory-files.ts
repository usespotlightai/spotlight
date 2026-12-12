import type { MemoryFileDto } from '@memory/application/dto/memory-file.dto';
import { fileOf } from '@memory/domain/services/memory-folder';
import type { RunContext } from '@memory/domain/value-objects/run-context';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';

/** A run's memory folder: each memory laid out at its key, its text byte for byte as its set sent it. */
export const memoryFilesOf = (
  memories: readonly StandingMemory[],
  runContext: RunContext,
  briefed: ReadonlySet<string>,
): MemoryFileDto[] =>
  memories.map((memory) => {
    const { repository, paths } = memory.scope;
    const elsewhere = !memory.scope.appliesAt(runContext);

    return {
      path: fileOf(memory),
      body: memory.content,
      key: memory.key.value,
      repository: repository
        ? { owner: repository.owner, name: repository.name }
        : null,
      paths: paths.map((each) => each.value),
      briefed: !elsewhere && briefed.has(memory.revisionId.value),
      elsewhere,
    };
  });
