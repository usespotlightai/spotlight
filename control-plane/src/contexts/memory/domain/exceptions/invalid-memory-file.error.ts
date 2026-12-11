import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

/** What is wrong with a memory file: its name, its frontmatter, the repository or paths in it, or the memory itself. */
export type MemoryFileProblem =
  | 'name'
  | 'frontmatter'
  | 'repository'
  | 'paths'
  | 'body';

export class InvalidMemoryFileError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly problem: MemoryFileProblem,
    readonly because: string,
  ) {
    super(`A memory file ${because}.`);
    this.name = 'InvalidMemoryFileError';
  }
}
