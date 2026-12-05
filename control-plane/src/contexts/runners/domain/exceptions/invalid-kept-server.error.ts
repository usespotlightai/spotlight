import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidKeptServerError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: string,
    rule: string,
  ) {
    super(`Kept server ${field} ${rule}.`);
    this.name = 'InvalidKeptServerError';
  }
}
