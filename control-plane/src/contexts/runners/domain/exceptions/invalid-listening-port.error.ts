import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidListeningPortError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(
    readonly field: string,
    rule: string,
  ) {
    super(`Listening port ${field} ${rule}.`);
    this.name = 'InvalidListeningPortError';
  }
}
