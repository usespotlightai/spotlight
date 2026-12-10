import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const MEMORY_FILE_FIELDS = ['repository', 'paths'] as const;

export type MemoryFileField = (typeof MEMORY_FILE_FIELDS)[number];

export class InvalidMemoryFileError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: MemoryFileField | null,
    readonly because: string,
  ) {
    super(`A memory file ${because}.`);
    this.name = 'InvalidMemoryFileError';
  }
}
