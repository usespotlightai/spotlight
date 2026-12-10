import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryRetirementVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Memory retirement ${id} changed since it was loaded.`);
    this.name = 'MemoryRetirementVersionConflictError';
  }
}
