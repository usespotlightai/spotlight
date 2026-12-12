import type { MemorySetSourceDto } from '@memory/application/dto/memory-set-resource.dto';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';

/** A memory set of a team as the web shows it: where it applies, where its files come from and what is wrong with it. */
export interface TeamMemorySetDto {
  readonly setId: string;
  readonly line: string | null;
  readonly station: string | null;
  readonly source: MemorySetSourceDto | null;
  readonly writable: boolean;
  readonly warnings: readonly ConfigurationProblem[];
}
