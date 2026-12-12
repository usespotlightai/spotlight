import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';

export interface MemorySetSourceDto {
  readonly repository: string;
  readonly path: string;
}

export interface MemorySetResourceDto {
  readonly id: string;
  readonly version: number;
  readonly address: string;
  readonly teamId: string;
  readonly line: string | null;
  readonly station: string | null;
  readonly source: MemorySetSourceDto | null;
  readonly files: Readonly<Record<string, string>>;
  readonly writable: boolean;
  readonly warnings: readonly ConfigurationProblem[];
}

export interface MemorySetCheckDto {
  readonly problems: readonly ConfigurationProblem[];
  readonly warnings: readonly ConfigurationProblem[];
}
