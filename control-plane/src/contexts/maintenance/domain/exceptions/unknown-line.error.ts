import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownLineError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(lineId: string) {
    super(`No line ${lineId}.`);
    this.name = 'UnknownLineError';
  }
}
