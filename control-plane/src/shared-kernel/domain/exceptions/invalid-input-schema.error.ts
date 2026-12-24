import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidInputSchemaError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(readonly because: string) {
    super(`Input schema ${because}.`);
    this.name = 'InvalidInputSchemaError';
  }
}
