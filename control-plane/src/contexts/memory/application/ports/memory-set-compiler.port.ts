import type { NamedMemoryFile } from '@memory/domain/aggregates/memory-set.aggregate';
import type { PlaceKeys } from '@memory/domain/value-objects/memory-set-place.vo';
import type { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';

export const MEMORY_SET_COMPILER = Symbol('MEMORY_SET_COMPILER');

interface CompiledMemorySet {
  readonly keys: PlaceKeys;
  readonly source: MemorySetSource | null;
  readonly files: readonly NamedMemoryFile[];
}

export type MemorySetParseResult =
  | ({ readonly ok: true } & CompiledMemorySet)
  | { readonly ok: false; readonly problems: readonly ConfigurationProblem[] };

export interface MemorySetCompilerPort {
  compile(input: unknown): MemorySetParseResult;
}
