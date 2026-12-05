import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ServerDidNotStartError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(port: number, because: string) {
    super(`The server on port ${port} did not start: ${because}`);
    this.name = 'ServerDidNotStartError';
  }
}
