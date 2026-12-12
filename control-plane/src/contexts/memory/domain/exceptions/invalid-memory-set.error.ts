import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidMemorySetError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: readonly string[],
    readonly because: string,
  ) {
    super(`A memory set ${field.join('.')} ${because}.`);
    this.name = 'InvalidMemorySetError';
  }
}
