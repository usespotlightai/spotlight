import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemorySetAlreadyExistsError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly scope: string) {
    super(
      `This team already has a memory set for ${scope}. Import the existing set.`,
    );
    this.name = 'MemorySetAlreadyExistsError';
  }
}
