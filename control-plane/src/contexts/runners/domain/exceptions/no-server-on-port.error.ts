import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoServerOnPortError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(port: number) {
    super(`No server of the sandbox listens on port ${port}.`);
    this.name = 'NoServerOnPortError';
  }
}
