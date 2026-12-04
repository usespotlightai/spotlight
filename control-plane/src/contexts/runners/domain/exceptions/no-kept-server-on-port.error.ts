import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoKeptServerOnPortError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(port: number) {
    super(`The sandbox kept no server on port ${port}.`);
    this.name = 'NoKeptServerOnPortError';
  }
}
