import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemorySetAlreadyExistsError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly scope: string) {
    super(
      `The team already has a memory set for ${scope}. Please import it instead.`,
    );
    this.name = 'MemorySetAlreadyExistsError';
  }
}
