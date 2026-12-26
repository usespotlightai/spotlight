import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoServerOnPortError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(port: number) {
    super(`No server is listening on port ${port} in this sandbox.`);
    this.name = 'NoServerOnPortError';
  }
}
